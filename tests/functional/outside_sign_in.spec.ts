import type { ApiClient } from '@japa/api-client'
import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import limiter from '@adonisjs/limiter/services/main'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import security from '#config/security'
import { SERVER } from '#contracts/logs'
import Account from '#models/account'
import ExternalIdentity from '#models/external_identity'
import Guardianship from '#models/guardianship'
import IdentityProvider from '#models/identity_provider'
import SecurityEvent from '#models/security_event'
import Session from '#models/session'
import IdentityProviders from '#services/sign_in_methods/identity_providers'
import { PASSWORD, createActive } from '#tests/helpers/accounts'
import { TestBrowser } from '#tests/helpers/browser'
import { startFakeProvider } from '#tests/helpers/fake_provider'
import { listJobs } from '#tests/helpers/jobs'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { createReferenceSchool } from '#tests/helpers/school'
import { onSchoolDay } from '#tests/helpers/school_day'
import { protect } from '#tests/helpers/second_step'
import { createStaff, signInAs } from '#tests/helpers/signed_in'
import { linkAccount, openSpace } from '#tests/helpers/spaces'

const problem = (name: string) => `/connexion?probleme=${name}`

/**
 * A provider that is on, and Paul Martin who is linked to it as "paul". He has no
 * role in the school.
 */
async function setup(client: ApiClient, cleanup: TestContext['cleanup']) {
  const fake = await startFakeProvider()
  cleanup(() => fake.stop())
  const id = await db.transaction((trx) =>
    new IdentityProviders(SERVER, '2026-10-01', trx).create({ name: 'Mon ENT', ...fake.keys })
  )
  await IdentityProvider.query().where({ id }).update({ isActive: true })
  const account = await createActive()
  const link = await linkAccount(account.id, id, 'paul')
  const start = `/api/auth/providers/${id}/start`
  const browser = new TestBrowser(client)

  const leave = async (from = browser, returnTo?: string, subject = 'paul') => {
    const search = returnTo === undefined ? '' : `?${new URLSearchParams({ returnTo })}`
    const url = await from.visit(start + search)
    return fake.signIn(url!, subject)
  }
  const signIn = async (from = browser, returnTo?: string, subject = 'paul') =>
    from.visit(await leave(from, returnTo, subject))
  return { fake, id, account, link, start, browser, leave, signIn }
}

const isSignedIn = async (browser: TestBrowser) =>
  (await codeOf(browser, 'GET', '/api/auth/session')) === null

test.group('Sign-in from a provider', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('opens the linked account, as on a shared computer', async ({ client, assert, cleanup }) => {
    const { browser, signIn, account, link } = await setup(client, cleanup)
    assert.equal(await signIn(), '/')
    const cookie = browser.setCookies.find((line) => line.startsWith('gadia_session'))!
    assert.notMatch(cookie, /Max-Age|Expires/i)
    assert.isFalse(browser.cookies.has('gadia_device'))
    const { login } = await dataOf(browser, 'GET', '/api/auth/session')
    assert.equal(login, account.login)
    const session = await Session.firstOrFail()
    assert.isTrue(session.isShared)
    assert.isNull(session.provedAt)
    assert.equal(session.externalIdentityId, link.id)
    assert.match(session.providerSessionHash!, /^[0-9a-f]{64}$/)
    await link.refresh()
    assert.isNotNull(link.lastUsedAt)
    const event = await SecurityEvent.findByOrFail('kind', 'signed_in')
    assert.equal(event.detail, 'Mon ENT')
  })

  test('keeps the browser in a cookie of this host only', async ({ client, assert, cleanup }) => {
    const { browser, leave } = await setup(client, cleanup)
    security.cookies.secure = true
    cleanup(() => {
      security.cookies.secure = false
    })
    await leave()
    const [line] = browser.setCookies
    assert.match(line, /^__Host-gadia_entry=[\w-]{43};/)
    for (const part of [/Max-Age=600/, /Secure/, /HttpOnly/, /SameSite=Lax/, /Path=\//]) {
      assert.match(line, part)
    }
    assert.notMatch(line, /Domain/i)
  })

  test('comes back to {0}, asked for {1}')
    .with([
      ['/appel?jour=lundi', '/appel?jour=lundi'],
      ['/', undefined],
      ['/', '//evil.example'],
      ['/', '/\\evil.example'],
      ['/', 'https://evil.example'],
      ['/', '/\t/evil.example'],
      ['/', '/api/school'],
      ['/', '/connexion'],
      ['/', `/${'a'.repeat(500)}`],
    ] as [string, string | undefined][])
    .run(async ({ client, assert, cleanup }, [expected, asked]) => {
      const { browser, signIn } = await setup(client, cleanup)
      assert.equal(await signIn(browser, asked), expected)
    })

  test('is refused in another browser', async ({ client, assert, cleanup }) => {
    const { leave } = await setup(client, cleanup)
    const address = await leave()
    const other = new TestBrowser(client)
    assert.equal(await other.visit(address), problem('ent-demande-expiree'))
    await leave(other)
    assert.equal(await other.visit(address), problem('ent-demande-expiree'))
    assert.isEmpty(await Session.all())
  })

  test('works once', async ({ client, assert, cleanup }) => {
    const { browser, leave } = await setup(client, cleanup)
    const address = await leave()
    const twin = new TestBrowser(client)
    for (const [name, value] of browser.cookies) twin.cookies.set(name, value)
    const pages = await Promise.all([browser.visit(address), twin.visit(address)])
    assert.sameMembers(pages, ['/', problem('ent-demande-expiree')])
    assert.lengthOf(await Session.all(), 1)
  })

  test('has to end within ten minutes', async ({ client, assert, cleanup }) => {
    const { browser, leave } = await setup(client, cleanup)
    const address = await leave()
    const row = await db.from('sign_in_requests').firstOrFail()
    const left = DateTime.fromJSDate(row.expires_at).diff(DateTime.now()).as('minutes')
    assert.approximately(left, 10, 0.2)
    await db.from('sign_in_requests').update({ expires_at: new Date(0) })
    assert.equal(await browser.visit(address), problem('ent-demande-expiree'))
  })

  test('does not end at another provider', async ({ client, assert, cleanup }) => {
    const { browser, leave, id } = await setup(client, cleanup)
    const keys = { issuer: 'https://other.example.org', clientId: 'a', clientSecret: 'b' }
    const other = await db.transaction((trx) =>
      new IdentityProviders(SERVER, '2026-10-01', trx).create({ name: 'Other', ...keys })
    )
    await IdentityProvider.query().where('id', other).update({ isActive: true })
    const address = await leave()
    const elsewhere = address.replace(id, other)
    assert.equal(await browser.visit(elsewhere), problem('ent-demande-expiree'))
    assert.equal(await browser.visit(address), '/')
  })

  test('works in two tabs, and after going back', async ({ client, assert, cleanup }) => {
    const { browser, leave } = await setup(client, cleanup)
    const first = await leave(browser, '/appel')
    const second = await leave(browser, '/absences')
    assert.equal(await browser.visit(first), '/appel')
    const { id } = await Session.firstOrFail()
    assert.equal(await browser.visit(second), '/absences')
    const sessions = await Session.all()
    assert.deepEqual(
      sessions.map((one) => one.id),
      [id]
    )
    assert.equal(await browser.visit(second), '/')
    assert.isTrue(await isSignedIn(browser))
  })

  test('does not take the place of somebody else', async ({ client, assert, cleanup }) => {
    const { signIn, leave } = await setup(client, cleanup)
    const { login } = await createActive('Alice')
    const browser = new TestBrowser(client)
    await browser.send('POST', '/api/auth/login', { login, password: PASSWORD })
    assert.equal(await signIn(browser), problem('ent-autre-compte'))
    const session = await dataOf(browser, 'GET', '/api/auth/session')
    assert.equal(session.login, login)
    assert.lengthOf(await Session.all(), 1)

    await browser.send('POST', '/api/auth/logout')
    assert.equal(await browser.visit(await leave(browser)), '/')
  })

  test('keeps a session that already opens as much', async ({ client, assert, cleanup }) => {
    const { signIn, id } = await setup(client, cleanup)
    const { martin } = await createReferenceSchool()
    const browser = await signInAs(client, martin.id)
    const { id: accountId } = await Account.findByOrFail('personId', martin.id)
    await linkAccount(accountId, id, 'claire')
    const come = () => signIn(browser, '/appel', 'claire')
    const readWay = async () => {
      const session = await Session.firstOrFail()
      return session.externalIdentityId
    }
    assert.equal(await come(), '/appel')
    assert.isNull(await readWay())
    await openSpace('teacher', true, [id])
    assert.equal(await come(), '/appel')
    assert.isNull(await readWay())
    await openSpace('teacher', false, [id])
    assert.equal(await come(), '/appel')
    assert.isNotNull(await readWay())
    const { roles } = await dataOf(browser, 'GET', '/api/auth/session')
    assert.deepEqual(roles, ['teacher'])
  })

  test('does not send endless false codes to the provider', async ({ client, assert, cleanup }) => {
    const { fake, leave } = await setup(client, cleanup)
    const browser = new TestBrowser(client, '198.51.100.7')
    const refusals = limiter.use({ requests: 300, duration: '15 mins' })
    await refusals.increment('provider_refusal_198.51.100.7')
    await refusals.set('provider_refusal_198.51.100.7', 299, '15 mins')
    fake.spoil({ key: 'unknown' })
    assert.equal(await browser.visit(await leave(browser)), problem('ent-refuse'))
    const { length } = fake.requests
    assert.equal(await browser.visit(await leave(browser)), problem('trop-essais'))
    assert.lengthOf(fake.requests, length)
  })

  test('is over for a waiting code once the provider is off', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { browser, signIn, account } = await setup(client, cleanup)
    const { code } = await protect(account)
    await signIn()
    await IdentityProvider.query().update({ isActive: false })
    const enter = codeOf(browser, 'POST', '/api/auth/mfa/code', { code: code() })
    assert.equal(await enter, 'E_SIGNED_OUT')
  })

  test('says that an account is not linked, and creates nothing', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { browser, signIn } = await setup(client, cleanup)
    assert.equal(await signIn(browser, '/', 'stranger'), problem('ent-compte-non-relie'))
    assert.lengthOf(await ExternalIdentity.all(), 1)
    assert.isEmpty(await Session.all())
  })

  test('does not open a disabled account', async ({ client, assert, cleanup }) => {
    const { signIn, account } = await setup(client, cleanup)
    await account.merge({ status: 'disabled' }).save()
    assert.equal(await signIn(), problem('ent-compte-indisponible'))
    assert.isEmpty(await Session.all())
  })

  test('does not bring back an access that was removed', async ({ client, assert, cleanup }) => {
    const { signIn, id } = await setup(client, cleanup)
    const { martin, paul } = await createReferenceSchool()
    const direct = await signInAs(client, martin.id)
    const account = await Account.findByOrFail('personId', martin.id)
    await linkAccount(account.id, id, 'claire')
    await openSpace('guardian', true, [id])
    const browser = new TestBrowser(client)
    assert.equal(await signIn(browser, '/', 'claire'), '/')
    assert.isNull(await codeOf(browser, 'GET', `/api/pupils/${paul.id}`))
    await Guardianship.query().where('pupilId', paul.id).update({ access: 'none' })
    for (const one of [browser, direct]) {
      assert.equal(await codeOf(one, 'GET', `/api/pupils/${paul.id}`), 'E_PUPIL_NOT_FOUND')
    }
  })

  test('asks the staff for their code, and stays the same way in', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { signIn, id, account, link } = await setup(client, cleanup)
    const { id: personId } = await createStaff('management')
    await db.from('staff_roles').where('person_id', personId).update('person_id', account.personId)
    await openSpace('management', false, [id])
    const { code } = await protect(account)
    const browser = new TestBrowser(client)
    assert.equal(await signIn(browser, '/appel'), '/verification?retour=%2Fappel')
    assert.deepEqual(await dataOf(browser, 'GET', '/api/auth/session'), { step: 'code' })
    assert.isEmpty(await listJobs())
    assert.isNull(await SecurityEvent.findBy('kind', 'signed_in'))

    const session = await dataOf(browser, 'POST', '/api/auth/mfa/code', { code: code() })
    assert.deepEqual(session.roles, ['management'])
    const row = await Session.firstOrFail()
    assert.equal(row.externalIdentityId, link.id)
    assert.isNotNull(row.provedAt)
    assert.isNotNull(row.providerSessionHash)
    const event = await SecurityEvent.findByOrFail('kind', 'signed_in')
    assert.equal(event.detail, 'Mon ENT')
  })

  test('leads to the page that explains a closed space', async ({ client, assert, cleanup }) => {
    const { signIn, id } = await setup(client, cleanup)
    const { paul } = await createReferenceSchool()
    await signInAs(client, paul.id)
    const { id: accountId } = await Account.findByOrFail('personId', paul.id)
    await linkAccount(accountId, id, 'pupil')
    const browser = new TestBrowser(client)
    assert.equal(await signIn(browser, '/appel', 'pupil'), problem('espace-ferme'))
    const { step, elsewhere } = await dataOf(browser, 'GET', '/api/auth/session')
    assert.equal(step, 'closed')
    assert.equal(elsewhere[0].role, 'pupil')
  })

  test('is not a proof for a grave change', async ({ client, assert, cleanup }) => {
    const { browser, signIn } = await setup(client, cleanup)
    await signIn()
    const change = () =>
      codeOf(browser, 'POST', '/api/account/recovery-email', { email: 'paul@example.org' })
    assert.equal(await change(), 'E_PROOF_REQUIRED')
    assert.isNull(await codeOf(browser, 'POST', '/api/auth/proof', { password: PASSWORD }))
    assert.notEqual(await change(), 'E_PROOF_REQUIRED')
  })

  test('stops when the provider is switched off meanwhile', async ({ client, assert, cleanup }) => {
    const { browser, leave, start } = await setup(client, cleanup)
    const address = await leave()
    await IdentityProvider.query().update({ isActive: false })
    assert.equal(await browser.visit(address), problem('ent-injoignable'))
    assert.equal(await browser.visit(start), problem('ent-injoignable'))
    assert.equal(await browser.visit('/api/auth/providers/x/start'), problem('ent-injoignable'))
    assert.isEmpty(await Session.all())
  })

  test('says what is wrong with the provider, and leaves the other way open', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { fake, browser, leave, account, start } = await setup(client, cleanup)
    const refused = await leave()
    fake.spoil({ key: 'unknown' })
    assert.equal(await browser.visit(refused), problem('ent-refuse'))
    const cancelled = new URL(await leave())
    cancelled.searchParams.delete('code')
    cancelled.searchParams.set('error', 'access_denied')
    assert.equal(await browser.visit(cancelled.href), problem('ent-refuse'))
    const empty = await leave()
    fake.spoil({ answer: 'empty' })
    assert.equal(await browser.visit(empty), problem('ent-injoignable'))

    await IdentityProvider.query().update({ issuer: 'http://127.0.0.1:1', updatedAt: new Date() })
    assert.equal(await browser.visit(start), problem('ent-injoignable'))
    const direct = { login: account.login, password: PASSWORD }
    assert.isNull(await codeOf(browser, 'POST', '/api/auth/login', direct))
  })

  test('writes neither the code nor the state anywhere', async ({ client, assert, cleanup }) => {
    const lines: string[] = []
    const { write } = process.stdout
    process.stdout.write = ((line: string | Uint8Array, ...rest: never[]) => {
      lines.push(String(line))
      return write.call(process.stdout, line, ...rest)
    }) as typeof write
    cleanup(() => {
      process.stdout.write = write
    })
    const { fake, browser, leave } = await setup(client, cleanup)
    const address = await leave()
    fake.spoil({ claims: { nonce: 'other' } })
    const page = await browser.visit(address)
    const { rows } = await db.rawQuery(`
      select to_jsonb(r)::text as text from sign_in_requests r
      union all select to_jsonb(e)::text from security_events e`)
    const { searchParams } = new URL(address)
    const written = [...lines, page, JSON.stringify(rows)].join('\n')
    for (const name of ['code', 'state']) assert.notInclude(written, searchParams.get(name)!)
  })
})
