import { setTimeout as delay } from 'node:timers/promises'
import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import encryption from '@adonisjs/core/services/encryption'
import testUtils from '@adonisjs/core/services/test_utils'
import { PASSWORD, createActive } from '#tests/helpers/accounts'
import { openJourney } from '#tests/helpers/provider_journey'
import { codeOf, dataOf } from '#tests/helpers/requests'

const PATH = '/api/auth/link'

test.group('Somebody who is not linked yet', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('is shown once, and written nowhere', async ({ client, assert, cleanup }) => {
    const { browser, signIn, id, fake } = await openJourney(client, cleanup)
    assert.equal(await codeOf(browser, 'GET', PATH), 'E_NO_PENDING_LINK')
    assert.equal(await signIn(browser, '/appel'), '/relier')
    const line = browser.setCookies.find((one) => one.startsWith('gadia_link='))!
    for (const part of [/Max-Age=900/, /HttpOnly/, /SameSite=Lax/]) assert.match(line, part)
    assert.notInclude(decodeURIComponent(line), 'paul')

    const { signOutUrl, ...shown } = await dataOf(browser, 'GET', PATH)
    assert.deepEqual(shown, {
      ...{ provider: { id, name: 'Mon ENT' }, shownName: 'Émile Colin', returnTo: '/appel' },
    })
    const url = new URL(signOutUrl)
    assert.equal(url.origin + url.pathname, `${new URL(fake.keys.issuer).origin}/logout`)
    assert.equal(
      url.searchParams.get('post_logout_redirect_uri'),
      'http://localhost:3333/connexion'
    )
    for (const table of ['sign_in_requests', 'external_identities', 'security_events']) {
      const { rows } = await db.rawQuery(`select to_jsonb(t)::text as text from ${table} t`)
      assert.notInclude(JSON.stringify(rows), 'Colin')
    }
  })

  test('cannot be invented, nor wait for ever', async ({ client, assert, cleanup }) => {
    const { browser, signIn, id } = await openJourney(client, cleanup)
    await signIn()
    const token = browser.cookies.get('gadia_link')!
    const pending = { providerId: id, subject: 'paul', sessionId: null, returnTo: '/' }
    const seal = (purpose: string, expiresIn: string | number) =>
      encryption.encrypt({ ...pending, shownName: null }, { purpose, expiresIn })
    const over = seal('pending-link', 1)
    await delay(5)
    for (const wrong of [`${token.slice(0, -4)}AAAA`, seal('other', '15m'), over]) {
      browser.cookies.set('gadia_link', wrong)
      assert.equal(await codeOf(browser, 'GET', PATH), 'E_NO_PENDING_LINK')
    }
    browser.cookies.set('gadia_link', seal('pending-link', '15m'))
    assert.isNull(await codeOf(browser, 'GET', PATH))
  })

  test('leaves the browser after {$self}')
    .with(['a request', 'a sign-out', 'a sign-in'] as const)
    .run(async ({ client, assert, cleanup }, way) => {
      const { browser, signIn } = await openJourney(client, cleanup)
      const { login } = await createActive()
      await signIn()
      assert.isTrue(browser.cookies.has('gadia_link'))
      if (way === 'a request') await browser.send('DELETE', PATH)
      if (way === 'a sign-out') await browser.send('POST', '/api/auth/logout')
      if (way === 'a sign-in') {
        await browser.send('POST', '/api/auth/login', { login, password: PASSWORD })
      }
      assert.isFalse(browser.cookies.has('gadia_link'))
    })
})
