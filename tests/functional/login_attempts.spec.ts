import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import AccountService from '#services/account_service'
import KnownDevices from '#services/known_devices'
import LoginAttempts from '#services/login_attempts'
import { newToken } from '#services/secret'
import { createPerson } from '#tests/helpers/people'

const attempts = new LoginAttempts()
const devices = new KnownDevices()
const START = DateTime.fromISO('2026-12-01T08:00:00Z')

async function createAccount(firstName: string, device?: string) {
  const { id } = await createPerson(firstName, 'Martin')
  const [account] = await new AccountService().create([id])
  if (device) await db.transaction((trx) => devices.remember(account.id, device, trx))
  return account
}

/**
 * Tries as soon as it is allowed, for less than a day. Returns the waits in
 * minutes.
 */
async function guessAllDay(login: string, device: string | null) {
  const waits: number[] = []
  let now = START
  let count = 0
  while (now < START.plus({ hours: 24 })) {
    const attempt = await attempts.reserve(login, device, now)
    if (attempt.allowed) {
      count++
    } else {
      waits.push(attempt.retryAfter / 60)
      now = now.plus({ seconds: attempt.retryAfter })
    }
  }
  return { count, waits }
}

test.group('LoginAttempts', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('allows 5 of 60 attempts at the same time', async ({ assert }) => {
    const results = await Promise.all(
      Array.from({ length: 60 }, () => attempts.reserve('paul.martin', null))
    )
    assert.lengthOf(
      results.filter(({ allowed }) => allowed),
      5
    )
  })

  test('waits longer and longer, 25 attempts a day at most ({$self})')
    .with(['paul.martin', 'nobody.here'])
    .run(async ({ assert }, login) => {
      await createAccount('Paul')
      const { count, waits } = await guessAllDay(login, null)
      assert.equal(count, 25)
      assert.deepEqual(waits.slice(0, 6), [2, 4, 8, 16, 30, 30])
      const spent = waits.slice(0, -1).reduce((sum, wait) => sum + wait, 0)
      assert.equal(waits.at(-1), 24 * 60 - spent)

      const tomorrow = START.plus({ hours: 24 })
      for (let i = 0; i < 5; i++) {
        const attempt = await attempts.reserve(login, null, tomorrow)
        assert.isTrue(attempt.allowed)
      }
      const next = await attempts.reserve(login, null, tomorrow)
      assert.isFalse(next.allowed)
    })

  test('lets the known device of a blocked account in', async ({ assert }) => {
    const device = newToken()
    await createAccount('Paul', device)
    await guessAllDay('paul.martin', null)
    const stranger = await attempts.reserve('paul.martin', newToken(), START)
    assert.isFalse(stranger.allowed)
    const { count } = await guessAllDay('paul.martin', device)
    assert.equal(count, 25)
  })

  test('counts each account of a family computer apart', async ({ assert }) => {
    const device = newToken()
    for (const name of ['Paul', 'Anne', 'Zoe']) await createAccount(name, device)
    for (const name of ['paul', 'anne', 'zoe']) {
      const { count } = await guessAllDay(`${name}.martin`, device)
      assert.equal(count, 25)
    }
    await createAccount('Hugo')
    assert.isFalse(await devices.isKnown('hugo.martin', device))
  })

  test('reads the login as people type it', async ({ assert }) => {
    for (const login of [
      'Hélène.Dupont ',
      'helene.dupont',
      ' HELENE.DUPONT',
      'He\u0301le\u0300ne.dupont',
    ]) {
      await attempts.reserve(login, null)
    }
    const rows = await db.from('login_attempts')
    assert.lengthOf(rows, 1)
    assert.equal(rows[0].count, 4)
    assert.notInclude(JSON.stringify(rows), 'dupont')
  })

  test('starts again after a success', async ({ assert }) => {
    for (let i = 0; i < 4; i++) await attempts.reserve('paul.martin', null)
    const attempt = await attempts.reserve('paul.martin', null)
    if (attempt.allowed) await attempts.clear(attempt.key)
    const next = await attempts.reserve('paul.martin', null)
    assert.isTrue(next.allowed)
  })
})
