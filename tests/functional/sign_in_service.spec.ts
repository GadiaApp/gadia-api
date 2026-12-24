import { setTimeout } from 'node:timers/promises'
import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import Account from '#models/account'
import Person from '#models/person'
import Session from '#models/session'
import PasswordService from '#services/password_service'
import SessionService from '#services/session_service'
import SignInService from '#services/sign_in_service'
import {
  BROWSER,
  PASSWORD,
  countComparisons,
  createActive,
  createPending,
  outcome,
} from '#tests/helpers/accounts'

const service = new SignInService()
const sessions = new SessionService()
const NEW_PASSWORD = 'another one 42'

function signIn(login: string, password = PASSWORD, browser = {}) {
  return service.signIn({ login, password, ...BROWSER, ...browser })
}

/**
 * Lets something happen between the check of a password and what follows
 */
class SlowPasswords extends PasswordService {
  constructor(private meanwhile: () => Promise<unknown>) {
    super()
  }

  async verify(stored: string | null, password: string) {
    const isRight = await super.verify(stored, password)
    await this.meanwhile()
    return isRight
  }
}

test.group('SignInService | sign in', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('does the same work for every failure', async ({ assert, cleanup }) => {
    await createActive('Paul')
    await createPending('Anne')
    const disabled = await createActive('Zoe')
    await disabled.merge({ status: 'disabled' }).save()

    const counter = countComparisons(cleanup)
    for (const login of ['paul.martin', 'anne.martin', 'zoe.martin', 'nobody.here']) {
      const before = counter.total
      const password = login === 'paul.martin' ? 'wrong password' : PASSWORD
      assert.equal(await outcome(signIn(login, password)), 'E_WRONG_CREDENTIALS')
      assert.equal(counter.total, before + 1)
    }
    assert.isEmpty(await Session.all())
  })

  test('says how long to wait', async ({ assert, cleanup }) => {
    await createActive()
    for (let i = 0; i < 5; i++) await outcome(signIn('paul.martin', 'wrong password'))
    const counter = countComparisons(cleanup)
    const error: any = await signIn('paul.martin').catch((reason) => reason)
    assert.equal(error.code, 'E_TOO_MANY_ATTEMPTS')
    assert.closeTo(Number(error.headers['Retry-After']), 120, 2)
    assert.equal(counter.total, 0)
  })

  test('keeps the token of a family computer', async ({ assert }) => {
    await createActive('Paul')
    await createActive('Anne')
    const first = await signIn('paul.martin')
    const second = await signIn('anne.martin', PASSWORD, { device: first.deviceToken })
    assert.equal(second.deviceToken, first.deviceToken)
    const invented = await signIn('paul.martin', PASSWORD, { device: 'invented' })
    assert.notEqual(invented.deviceToken, 'invented')
  })

  test('lets a teacher in on a shared computer they used before', async ({ assert }) => {
    await createActive()
    const { deviceToken, session } = await signIn('paul.martin', PASSWORD, { isShared: true })
    assert.isTrue(session.isShared)
    for (let i = 0; i < 6; i++) await outcome(signIn('paul.martin', 'wrong password'))
    assert.equal(await outcome(signIn('paul.martin')), 'E_TOO_MANY_ATTEMPTS')
    const again = signIn('paul.martin', PASSWORD, { isShared: true, device: deviceToken })
    assert.equal(await outcome(again), 'done')
  })

  test('survives a pause of the database while a class signs in', async ({ assert }) => {
    class InstantPasswords extends PasswordService {
      async verify() {
        return true
      }
    }
    const instant = new SignInService(new InstantPasswords())
    const logins = []
    for (let i = 0; i < 15; i++) {
      const { login } = await createActive()
      logins.push(login)
    }

    const pause = await db.transaction()
    await pause.rawQuery('lock table sessions')
    const all = Promise.all(
      logins.map((login) => outcome(instant.signIn({ login, password: PASSWORD, ...BROWSER })))
    )
    await setTimeout(300)
    await pause.commit()
    const results = await Promise.race([all, setTimeout(5000, ['stuck'])])
    assert.deepEqual(
      results,
      logins.map(() => 'done')
    )
  })

  test('ignores the NUL characters of a login', async ({ assert }) => {
    await createActive()
    assert.equal(await outcome(signIn('paul\0.martin')), 'done')
    assert.equal(await outcome(signIn('\0')), 'E_WRONG_CREDENTIALS')
  })

  test('opens nothing with a password replaced meanwhile', async ({ assert }) => {
    const account = await createActive()
    const { session } = await signIn('paul.martin')
    const slow = new SignInService(
      new SlowPasswords(() =>
        service.changePassword({
          accountId: account.id,
          sessionId: session.id,
          currentPassword: PASSWORD,
          newPassword: NEW_PASSWORD,
          source: BROWSER,
        })
      )
    )
    const late = slow.signIn({ login: 'paul.martin', password: PASSWORD, ...BROWSER })
    assert.equal(await outcome(late), 'E_WRONG_CREDENTIALS')
    assert.lengthOf(await Session.all(), 1)
  })

  test('opens nothing for an account disabled meanwhile', async ({ assert }) => {
    const account = await createActive()
    const slow = new SignInService(
      new SlowPasswords(() =>
        Account.query().where('id', account.id).update({ status: 'disabled' })
      )
    )
    const late = slow.signIn({ login: 'paul.martin', password: PASSWORD, ...BROWSER })
    assert.equal(await outcome(late), 'E_WRONG_CREDENTIALS')
    assert.isEmpty(await Session.all())
  })
})

test.group('SignInService | change of password', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  async function setup() {
    const account = await createActive()
    const current = await signIn('paul.martin')
    const other = await signIn('paul.martin')
    const change = (currentPassword: string, newPassword = NEW_PASSWORD) =>
      service.changePassword({
        accountId: account.id,
        sessionId: current.session.id,
        currentPassword,
        newPassword,
        source: BROWSER,
      })
    return { current, other, change }
  }

  test('keeps the session in use and closes the others', async ({ assert }) => {
    const { current, other, change } = await setup()
    await change(PASSWORD)
    assert.isNotNull(await sessions.find(current.token))
    assert.isNull(await sessions.find(other.token))
    assert.equal(await outcome(signIn('paul.martin')), 'E_WRONG_CREDENTIALS')
    assert.equal(await outcome(signIn('paul.martin', NEW_PASSWORD)), 'done')
  })

  test('has its own count of attempts', async ({ assert }) => {
    const { change } = await setup()
    for (let i = 0; i < 5; i++) {
      assert.equal(await outcome(change('wrong password')), 'E_WRONG_CREDENTIALS')
    }
    assert.equal(await outcome(change(PASSWORD)), 'E_TOO_MANY_ATTEMPTS')
    assert.equal(await outcome(signIn('paul.martin')), 'done')
  })

  test('refuses the usage name', async ({ assert }) => {
    const { change } = await setup()
    await Person.query().update({ usageName: 'Lefebvre' })
    assert.equal(await outcome(change(PASSWORD, 'kt7 lefebvre zq4')), 'E_WEAK_PASSWORD')
  })

  test('changes nothing when the new one is refused', async ({ assert }) => {
    const { other, change } = await setup()
    for (let i = 0; i < 7; i++) {
      assert.equal(await outcome(change(PASSWORD, 'motdepasse2026')), 'E_WEAK_PASSWORD')
    }
    assert.isNotNull(await sessions.find(other.token))
    assert.equal(await outcome(signIn('paul.martin')), 'done')
  })
})
