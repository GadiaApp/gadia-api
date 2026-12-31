import { setTimeout } from 'node:timers/promises'
import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import limiter from '@adonisjs/limiter/services/main'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import security from '#config/security'
import Session from '#models/session'
import StaffRole from '#models/staff_role'
import { WrongCredentials } from '#exceptions/sign_in_exceptions'
import { failureKey, limitFailures } from '#services/address_limit'
import { TestBrowser } from '#tests/helpers/browser'
import { PASSWORD, createActive, createPending, outcome } from '#tests/helpers/accounts'

const LOGIN = { login: 'paul.martin', password: PASSWORD }

function dataOf(response: { body(): any }) {
  return response.body().data
}

async function signIn(client: ApiClient, body = {}) {
  const browser = new TestBrowser(client)
  const response = await browser.send('POST', '/api/auth/login', { ...LOGIN, ...body })
  response.assertStatus(200)
  return browser
}

test.group('Sign in', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('goes from the printed code to a new password', async ({ client, assert }) => {
    const { code } = await createPending()
    const browser = new TestBrowser(client)
    const signedOut = await browser.send('GET', '/api/auth/session')
    signedOut.assertStatus(401)
    assert.equal(signedOut.body().error.code, 'E_SIGNED_OUT')

    const checked = await browser.send('POST', '/api/auth/activation/check', {
      login: LOGIN.login,
      code,
    })
    assert.deepEqual(dataOf(checked), { firstName: 'Paul' })
    const weak = await browser.send('POST', '/api/auth/activation', {
      ...LOGIN,
      code,
      password: 'short',
    })
    weak.assertStatus(422)
    assert.deepInclude(weak.body().error, {
      code: 'E_WEAK_PASSWORD',
      fields: [
        {
          field: 'password',
          rule: 'too_short',
          message: 'The password must have at least 12 characters',
        },
      ],
    })

    const name = { firstName: 'Paul', lastName: 'Martin' }
    const account = {
      step: 'done',
      login: 'paul.martin',
      ...name,
      roles: [],
      actions: [],
      canLend: false,
      elsewhere: [],
      asksDevice: false,
      isShared: false,
    }
    const activated = await browser.send('POST', '/api/auth/activation', { ...LOGIN, code })
    assert.deepEqual(dataOf(activated), { ...account, openedAt: dataOf(activated).openedAt })
    const session = await browser.send('GET', '/api/auth/session')
    assert.deepEqual(dataOf(session), { ...account, openedAt: dataOf(session).openedAt })

    const signedOutAgain = await browser.send('POST', '/api/auth/logout')
    signedOutAgain.assertStatus(200)
    assert.deepEqual(dataOf(signedOutAgain), { provider: null })
    assert.deepEqual([...browser.cookies.keys()], ['gadia_device'])
    assert.isEmpty(await Session.all())
    const twice = await browser.send('POST', '/api/auth/logout')
    twice.assertStatus(200)

    const back = await browser.send('POST', '/api/auth/login', LOGIN)
    assert.deepEqual(dataOf(back), { ...account, openedAt: dataOf(back).openedAt })
    const passwords = { currentPassword: PASSWORD, newPassword: 'another one 42' }
    const changed = await browser.send('POST', '/api/account/password', passwords)
    changed.assertStatus(200)
    const still = await browser.send('GET', '/api/auth/session')
    still.assertStatus(200)

    const { rows } = await db.rawQuery('select e::text as line from security_events e')
    assert.isAtLeast(rows.length, 5)
    const logs = JSON.stringify(rows)
    for (const secret of [code, PASSWORD, 'another one 42', ...browser.cookies.values()]) {
      assert.notInclude(logs, secret)
    }
  })

  test('gives the same answer to an unknown login', async ({ client, assert }) => {
    await createActive()
    const errors = []
    for (const login of ['paul.martin', 'nobody.here']) {
      const browser = new TestBrowser(client)
      const response = await browser.send('POST', '/api/auth/login', { login, password: 'wrong' })
      response.assertStatus(401)
      assert.isEmpty(browser.setCookies)
      errors.push(response.body().error)
    }
    assert.deepEqual(errors[0], errors[1])
  })

  test('closes the session that the browser had', async ({ client, assert }) => {
    await createActive()
    const browser = await signIn(client)
    const former = await Session.firstOrFail()
    await browser.send('POST', '/api/auth/login', LOGIN)
    const sessions = await Session.all()
    assert.lengthOf(sessions, 1)
    assert.notEqual(sessions[0].id, former.id)
  })

  test('forgets a cookie that is no longer valid', async ({ client, assert }) => {
    await createActive()
    const browser = await signIn(client)
    await Session.query().delete()
    const response = await browser.send('GET', '/api/auth/session')
    response.assertStatus(401)
    assert.isFalse(browser.cookies.has('gadia_session'))
  })
})

test.group('Sign in | cookies', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('are readable by nothing but the server', async ({ client, assert }) => {
    await createActive()
    const browser = await signIn(client)
    const [session, device] = browser.setCookies
    assert.match(
      session,
      /^gadia_session=[\w-]{43}; Max-Age=15552000; Path=\/; HttpOnly; SameSite=Lax$/
    )
    assert.match(
      device,
      /^gadia_device=[\w-]{43}; Max-Age=15552000; Path=\/; HttpOnly; SameSite=Lax$/
    )
  })

  test('are tied to the exact host over HTTPS', async ({ client, assert, cleanup }) => {
    security.cookies.secure = true
    cleanup(() => {
      security.cookies.secure = false
    })
    await createActive()
    const browser = await signIn(client)
    assert.sameMembers([...browser.cookies.keys()], ['__Host-gadia_session', '__Host-gadia_device'])
    for (const line of browser.setCookies) {
      assert.match(line, /; Path=\/; HttpOnly; Secure; SameSite=Lax$/)
      assert.notMatch(line, /Domain/i)
    }
    const session = await browser.send('GET', '/api/auth/session')
    session.assertStatus(200)
    await browser.send('POST', '/api/auth/logout')
    assert.match(browser.setCookies[0], /^__Host-gadia_session=;.*Path=\/; HttpOnly; Secure/)
  })

  test('disappear with the browser on a shared computer', async ({ client, assert }) => {
    await createActive()
    const browser = await signIn(client, { isShared: true })
    assert.match(browser.setCookies[1], /^gadia_device=/)
    assert.match(
      browser.setCookies[0],
      /^gadia_session=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax$/
    )
  })

  test('last less for the staff', async ({ client, assert }) => {
    const { personId } = await createActive()
    await StaffRole.create({ personId, role: 'admin', startsOn: '2020-01-01' })
    const browser = await signIn(client)
    assert.match(browser.setCookies[0], /Max-Age=604800;/)
  })
})

test.group('Sign in | limit by address', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  const ADDRESS = '198.51.100.7'
  const failures = limiter.use({ requests: 300, duration: '15 mins' })

  test('stops new devices, not those already used', async ({ client, assert }) => {
    await createActive()
    const known = await signIn(client)
    const atSchool = new TestBrowser(client, ADDRESS)
    for (const [name, value] of known.cookies) atSchool.cookies.set(name, value)
    await failures.set(failureKey(ADDRESS), 299, '15 mins')

    const stranger = new TestBrowser(client, ADDRESS)
    const wrong = { ...LOGIN, login: 'nobody.here' }
    const last = await stranger.send('POST', '/api/auth/login', wrong)
    last.assertStatus(401)
    const refused = await stranger.send('POST', '/api/auth/login', LOGIN)
    refused.assertStatus(429)
    assert.closeTo(Number(refused.header('retry-after')), 900, 5)
    const code = await stranger.send('POST', '/api/auth/activation/check', {
      login: 'a',
      code: 'b',
    })
    code.assertStatus(429)
    const accepted = await atSchool.send('POST', '/api/auth/login', LOGIN)
    accepted.assertStatus(200)
  })

  test('counts the guesses made at the same time', async ({ assert }) => {
    await failures.set(failureKey(ADDRESS), 290, '15 mins')
    const source = { address: ADDRESS, login: 'nobody.here', device: null }
    const guess = () =>
      limitFailures(source, async () => {
        await setTimeout(50)
        throw new WrongCredentials()
      })
    const results = await Promise.all(Array.from({ length: 40 }, () => outcome(guess())))
    assert.lengthOf(
      results.filter((code) => code === 'E_WRONG_CREDENTIALS'),
      10
    )
  })

  test('gives back the attempts that it refuses', async ({ assert }) => {
    const source = { address: ADDRESS, login: 'nobody.here', device: null }
    await failures.set(failureKey(ADDRESS), 299, '15 mins')
    const slow = () => limitFailures(source, () => setTimeout(100))
    const results = await Promise.all(Array.from({ length: 20 }, () => outcome(slow())))
    assert.include(results, 'E_TOO_MANY_ATTEMPTS')
    assert.equal(await failures.remaining(failureKey(ADDRESS)), 1)
  })

  test('only counts the guesses', async ({ client, assert }) => {
    const { code } = await createPending()
    const browser = new TestBrowser(client, ADDRESS)
    await browser.send('POST', '/api/auth/activation', { ...LOGIN, code, password: 'short' })
    await browser.send('POST', '/api/auth/login', {})
    assert.equal(await failures.remaining(failureKey(ADDRESS)), 300)
    await browser.send('POST', '/api/auth/activation', { ...LOGIN, code })
    assert.equal(await failures.remaining(failureKey(ADDRESS)), 300)
    await browser.send('POST', '/api/auth/login', { ...LOGIN, password: 'wrong' })
    assert.equal(await failures.remaining(failureKey(ADDRESS)), 299)
  })
})
