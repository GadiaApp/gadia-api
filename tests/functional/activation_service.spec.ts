import { test } from '@japa/runner'
import ace from '@adonisjs/core/services/ace'
import emitter from '@adonisjs/core/services/emitter'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import Account from '#models/account'
import Session from '#models/session'
import ActivationService from '#services/activation_service'
import SessionService from '#services/session_service'
import SignInService from '#services/sign_in_service'
import { BROWSER, PASSWORD, createActive, createPending, outcome } from '#tests/helpers/accounts'

const service = new ActivationService()
const signIn = new SignInService()

class BrokenSessions extends SessionService {
  async open(): Promise<never> {
    throw new Error('broken')
  }
}

function activate(login: string, code: string, password = PASSWORD) {
  return service.activate({ login, code, password, ...BROWSER })
}

test.group('ActivationService', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('prints codes that can be read, and keeps none', async ({ assert }) => {
    const { account, code } = await createPending()
    assert.match(code, /^([2-9A-HJ-NP-Z]{4}-){2}[2-9A-HJ-NP-Z]{4}$/)
    const rows = await db.from('activation_codes')
    assert.lengthOf(rows, 1)
    assert.notInclude(JSON.stringify(rows), code)
    const days = (rows[0].expires_at - Date.now()) / 86_400_000
    assert.closeTo(days, 60, 0.01)
    assert.deepEqual(await service.check('paul.martin', code, BROWSER), { firstName: 'Paul' })
    assert.equal(account.status, 'pending')
    assert.deepEqual(await service.issue([]), [])
  })

  test('activates the account and signs in', async ({ assert }) => {
    const { account, code } = await createPending()
    const { token, deviceToken } = await activate('Paul.Martin ', ` ${code.toLowerCase()} `)
    assert.isNotNull(await new SessionService().find(token))
    assert.isNotNull(deviceToken)
    await account.refresh()
    assert.equal(account.status, 'active')
    const again = signIn.signIn({ login: 'paul.martin', password: PASSWORD, ...BROWSER })
    assert.equal(await outcome(again), 'done')
  })

  test('accepts a code once, even used twice at the same time', async ({ assert }) => {
    const { code } = await createPending()
    const results = await Promise.all([
      outcome(activate('paul.martin', code, 'first secret 12')),
      outcome(activate('paul.martin', code, 'second secret 12')),
    ])
    assert.sameMembers(results, ['done', 'E_WRONG_CODE'])
    assert.equal(await outcome(activate('paul.martin', code)), 'E_WRONG_CODE')
    assert.lengthOf(await Session.all(), 1)
  })

  test('refuses a wrong, former, expired or foreign code', async ({ assert }) => {
    const { account, code } = await createPending()
    const { code: foreign } = await createPending('Anne')
    const [{ code: latest }] = await service.issue([account.id])
    for (const wrong of ['', 'ABCD-EFGH-JKLM', code, foreign]) {
      assert.equal(await outcome(service.check('paul.martin', wrong, BROWSER)), 'E_WRONG_CODE')
      assert.equal(await outcome(activate('paul.martin', wrong)), 'E_WRONG_CODE')
    }
    assert.equal(await outcome(service.check('nobody.here', latest, BROWSER)), 'E_WRONG_CODE')
    await db.from('activation_codes').update({ expires_at: new Date() })
    assert.equal(await outcome(activate('paul.martin', latest)), 'E_WRONG_CODE')
  })

  test('keeps the code when the password is refused', async ({ assert }) => {
    const { code } = await createPending()
    assert.equal(await outcome(activate('paul.martin', code, 'short')), 'E_WEAK_PASSWORD')
    assert.equal(await outcome(activate('paul.martin', code, 'paul martin 12')), 'E_WEAK_PASSWORD')
    assert.equal(await outcome(activate('paul.martin', code)), 'done')
  })

  test('never enables a disabled account', async ({ assert }) => {
    const { account, code } = await createPending()
    await account.merge({ status: 'disabled' }).save()
    assert.equal(await outcome(service.check('paul.martin', code, BROWSER)), 'E_WRONG_CODE')
    assert.equal(await outcome(activate('paul.martin', code)), 'E_WRONG_CODE')
    await account.refresh()
    assert.equal(account.status, 'disabled')
  })

  test('replaces a forgotten password and signs out everywhere', async ({ assert }) => {
    const account = await createActive()
    const credentials = { login: 'paul.martin', password: PASSWORD, ...BROWSER }
    const former = await signIn.signIn(credentials)
    const [{ code }] = await service.issue([account.id])
    assert.equal(await outcome(signIn.signIn(credentials)), 'done')

    const wrong = { ...credentials, password: 'wrong' }
    for (let i = 0; i < 6; i++) await outcome(signIn.signIn(wrong))
    assert.equal(await outcome(signIn.signIn(credentials)), 'E_TOO_MANY_ATTEMPTS')

    await activate('paul.martin', code, 'a brand new one')
    assert.isNull(await new SessionService().find(former.token))
    assert.lengthOf(await Session.all(), 1)
    assert.lengthOf(await db.from('known_devices'), 1)
    assert.equal(await outcome(signIn.signIn(credentials)), 'E_WRONG_CREDENTIALS')
    const fresh = signIn.signIn({ ...credentials, password: 'a brand new one' })
    assert.equal(await outcome(fresh), 'done')
  })

  test('unblocks the own device of the person', async ({ assert }) => {
    const account = await createActive('Paul')
    await createActive('Anne')
    const first = await signIn.signIn({ login: 'paul.martin', password: PASSWORD, ...BROWSER })
    const phone = { ...BROWSER, device: first.deviceToken }
    await signIn.signIn({ login: 'anne.martin', password: PASSWORD, ...phone })
    const paul = { login: 'paul.martin', ...phone }
    for (let i = 0; i < 6; i++) await outcome(signIn.signIn({ ...paul, password: 'wrong' }))

    const [{ code }] = await service.issue([account.id])
    const { deviceToken } = await service.activate({ ...paul, code, password: 'a brand new one' })
    assert.equal(deviceToken, first.deviceToken)
    const again = signIn.signIn({ ...paul, password: 'a brand new one' })
    assert.equal(await outcome(again), 'done')
  })

  test('does the same work for an unknown login', async ({ assert, cleanup }) => {
    await createPending()
    let queries = 0
    const count = () => queries++
    emitter.on('db:query', count)
    db.connection().getReadClient().on('query', count)
    cleanup(() => {
      emitter.off('db:query', count)
      db.connection().getReadClient().off('query', count)
    })
    const work = async (login: string) => {
      const before = queries
      await outcome(service.check(login, 'ABCD-EFGH-JKLM', BROWSER))
      return queries - before
    }
    const known = await work('paul.martin')
    assert.isAbove(known, 0)
    assert.equal(await work('nobody.here'), known)
  })

  test('changes nothing when a part fails', async ({ assert }) => {
    const account = await createActive()
    await signIn.signIn({ login: 'paul.martin', password: PASSWORD, ...BROWSER })
    const [{ code }] = await service.issue([account.id])
    const broken = new ActivationService(new SignInService(undefined, new BrokenSessions()))
    await assert.rejects(
      () => broken.activate({ login: 'paul.martin', code, password: 'a new one 42', ...BROWSER }),
      'broken'
    )
    const { passwordHash } = await Account.findOrFail(account.id)
    assert.equal(passwordHash, account.passwordHash)
    assert.lengthOf(await Session.all(), 1)
    assert.lengthOf(await db.from('known_devices'), 1)
    assert.equal(await outcome(service.check('paul.martin', code, BROWSER)), 'done')
  })
})

test.group('account:code', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('replaces the code of an account', async ({ assert }) => {
    const { code } = await createPending()
    const command = await ace.exec('account:code', ['Paul.Martin'])
    assert.equal(command.exitCode, 0)
    assert.equal(await outcome(service.check('paul.martin', code, BROWSER)), 'E_WRONG_CODE')
  })

  test('refuses an unknown or disabled account', async ({ assert }) => {
    const { account } = await createPending()
    await account.merge({ status: 'disabled' }).save()
    for (const [login, message] of [
      ['nobody', /No account/],
      ['paul.martin', /disabled/],
    ] as const) {
      const command = await ace.exec('account:code', [login])
      assert.equal(command.exitCode, 1)
      assert.match(command.error.message, message)
    }
  })
})
