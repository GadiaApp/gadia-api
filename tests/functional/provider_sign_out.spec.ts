import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import testUtils from '@adonisjs/core/services/test_utils'
import IdentityProvider from '#models/identity_provider'
import SecurityEvent from '#models/security_event'
import Session from '#models/session'
import { PASSWORD, createActive } from '#tests/helpers/accounts'
import { TestBrowser } from '#tests/helpers/browser'
import type { Spoiled } from '#tests/helpers/fake_provider'
import { openJourney } from '#tests/helpers/provider_journey'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { linkAccount } from '#tests/helpers/spaces'

/**
 * Paul, who can come as "paul" and as "second"
 */
async function setup(client: ApiClient, cleanup: TestContext['cleanup']) {
  const journey = await openJourney(client, cleanup)
  const account = await createActive()
  await linkAccount(account.id, journey.id, 'paul')
  await linkAccount(account.id, journey.id, 'second')
  const send = async (token: string) => {
    const url = `/api/auth/providers/${journey.id}/logout`
    const response = await new TestBrowser(client).submit(url, { logout_token: token })
    return response.body().error?.code ?? 'done'
  }
  const notify = async (own: Record<string, unknown>) => send(await journey.fake.writeNotice(own))
  const come = async (subject = 'paul') => {
    const browser = new TestBrowser(client)
    await journey.signIn(browser, '/', subject)
    return browser
  }
  return { ...journey, account, send, notify, come }
}

const isIn = async (browser: TestBrowser) =>
  (await codeOf(browser, 'GET', '/api/auth/session')) === null

test.group('Signing out of a provider', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('is offered after leaving Gadia', async ({ client, assert, cleanup }) => {
    const { come, fake } = await setup(client, cleanup)
    const browser = await come()
    const { provider } = await dataOf(browser, 'POST', '/api/auth/logout')
    assert.equal(provider.name, 'Mon ENT')
    const url = new URL(provider.signOutUrl)
    assert.equal(url.origin + url.pathname, `${new URL(fake.keys.issuer).origin}/logout`)
    assert.equal(url.searchParams.get('client_id'), fake.keys.clientId)
    assert.isFalse(await isIn(browser))
    assert.deepEqual(await dataOf(browser, 'POST', '/api/auth/logout'), { provider: null })
  })

  test('does not keep anybody in when the provider is down', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { come } = await setup(client, cleanup)
    const browser = await come()
    await IdentityProvider.query().update({ issuer: 'http://127.0.0.1:1', updatedAt: new Date() })
    assert.deepEqual(await dataOf(browser, 'POST', '/api/auth/logout'), {
      provider: { name: 'Mon ENT', signOutUrl: null },
    })
    assert.isEmpty(await Session.all())
  })

  test('closes the session that is named, on a personal device too', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { come, notify, fake } = await setup(client, cleanup)
    const phone = await come()
    assert.isNull(await codeOf(phone, 'POST', '/api/auth/device', { isPersonal: true }))
    fake.spoil({ claims: { sid: 'other' } })
    const computer = await come()
    fake.spoil({})
    assert.equal(await notify({ sid: 'sid-paul' }), 'done')
    assert.deepEqual([await isIn(phone), await isIn(computer)], [false, true])
    const event = await SecurityEvent.findByOrFail('kind', 'provider_signed_out')
    assert.equal(event.detail, 'Mon ENT')
  })

  test('closes all that this person opened when no session is named', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { come, notify, account } = await setup(client, cleanup)
    const [one, two, second] = [await come(), await come(), await come('second')]
    const direct = new TestBrowser(client)
    const credentials = { login: account.login, password: PASSWORD }
    await dataOf(direct, 'POST', '/api/auth/login', credentials)
    assert.equal(await notify({ sub: 'paul' }), 'done')
    const left = await Promise.all([one, two, second, direct].map(isIn))
    assert.deepEqual(left, [false, false, true, true])
  })

  test('closes a session whose name was never told', async ({ client, assert, cleanup }) => {
    const { come, notify, fake } = await setup(client, cleanup)
    fake.spoil({ claims: { sid: undefined } })
    const browser = await come()
    fake.spoil({})
    assert.equal(await notify({ sid: 'unknown' }), 'done')
    assert.isTrue(await isIn(browser))
    assert.equal(await notify({ sid: 'unknown', sub: 'paul' }), 'done')
    assert.isFalse(await isIn(browser))
  })

  test('is refused with {what}')
    .with([
      { what: 'no signature', spoiled: { algorithm: 'none' } },
      { what: 'a signature made with the secret', spoiled: { algorithm: 'HS256' } },
      { what: 'an unknown key', spoiled: { key: 'unknown' } },
      { what: 'another audience', spoiled: { claims: { aud: 'other' } } },
      { what: 'another issuer', spoiled: { claims: { iss: 'https://other.example.org' } } },
      { what: 'a nonce', spoiled: { claims: { nonce: 'x' } } },
      { what: 'no event', spoiled: { claims: { events: undefined } } },
      { what: 'no identifier', spoiled: { claims: { jti: undefined } } },
      { what: 'nobody', spoiled: { claims: { sub: undefined } } },
      {
        what: 'an old date',
        spoiled: { claims: { iat: Math.floor(Date.now() / 1000) - 600, exp: undefined } },
      },
    ] satisfies { what: string; spoiled: Partial<Spoiled> }[])
    .run(async ({ client, assert, cleanup }, { spoiled }) => {
      const { come, notify, fake } = await setup(client, cleanup)
      const browser = await come()
      fake.spoil(spoiled)
      assert.equal(await notify({ sub: 'paul' }), 'E_NOTICE_REFUSED')
      assert.isTrue(await isIn(browser))
    })

  test('works once for each notice', async ({ client, assert, cleanup }) => {
    const { come, send, fake } = await setup(client, cleanup)
    const token = await fake.writeNotice({ sub: 'paul' })
    const first = await come()
    assert.equal(await send(token), 'done')
    assert.isFalse(await isIn(first))
    const second = await come()
    assert.equal(await send(token), 'done')
    assert.isTrue(await isIn(second))
  })
})
