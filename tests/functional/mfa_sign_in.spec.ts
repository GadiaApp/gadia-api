import { randomUUID } from 'node:crypto'
import { setTimeout } from 'node:timers/promises'
import { DateTime } from 'luxon'
import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import limiter from '@adonisjs/limiter/services/main'
import router from '@adonisjs/core/services/router'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import Account from '#models/account'
import Session from '#models/session'
import StaffRole from '#models/staff_role'
import { today } from '#services/calendar'
import DelegationService from '#services/delegation_service'
import SecondStepService from '#services/second_step_service'
import SignInService from '#services/sign_in_service'
import { createStructure } from '#tests/helpers/people'
import { failureKey } from '#services/address_limit'
import ActivationService from '#services/activation_service'
import SessionService from '#services/session_service'
import { BROWSER, PASSWORD, createActive, outcome } from '#tests/helpers/accounts'
import { TestBrowser } from '#tests/helpers/browser'
import { listKinds } from '#tests/helpers/logs'
import { createTeaching } from '#tests/helpers/courses'
import { protect } from '#tests/helpers/second_step'

const LOGIN = { login: 'paul.martin', password: PASSWORD }

/**
 * What a person can still do before the second step
 */
const OPEN = ['GET /api/auth/session', 'POST /api/auth/mfa/code']

/**
 * An information display is not a person: a second step means nothing there
 */
const OF_DISPLAYS = ['/api/display', '/api/display/code']
const PUBLIC = [
  '/api/calendars/',
  '/api',
  '/api/health/',
  '/api/auth/login',
  '/api/auth/logout',
  '/api/auth/link',
  '/api/auth/methods',
  '/api/auth/providers/',
  '/api/auth/activation',
  '/api/auth/password/',
]

const isPublic = (pattern: string) =>
  PUBLIC.some((path) => (path === '/api' ? pattern === path : pattern.startsWith(path)))

function listClosedRoutes() {
  return Object.values(router.toJSON())
    .flat()
    .filter(({ pattern }) => pattern.startsWith('/api') && !pattern.startsWith('/api/test/'))
    .filter(({ pattern }) => !isPublic(pattern) && !OF_DISPLAYS.includes(pattern))
    .map(({ methods, pattern }) => ({ method: methods[0] as 'GET', pattern }))
    .filter(({ method, pattern }) => !(method === 'GET' && pattern.startsWith('/api/school')))
    .filter(({ method, pattern }) => !(method === 'GET' && pattern === '/api/display-images/:id'))
}

const PAST = { startsOn: '2020-01-01' }

async function giveTeaching({ personId: teacherId }: Account) {
  const { classA } = await createStructure()
  await createTeaching({ groupId: classA.id, teacherId, subject: 'Maths', ...PAST })
}

const giveRole = (account: Account, role: 'management' | 'admin' = 'management') =>
  StaffRole.create({ personId: account.personId, role, startsOn: '2020-01-01' })

async function start(client: ApiClient, login = LOGIN) {
  const browser = new TestBrowser(client)
  const response = await browser.send('POST', '/api/auth/login', login)
  const enter = (code: string) => browser.send('POST', '/api/auth/mfa/code', { code })
  return { browser, enter, data: response.body().data }
}

test.group('Second step of the sign-in', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('is asked after the password, and tells nothing before', async ({ client, assert }) => {
    const account = await createActive()
    const { code } = await protect(account)
    const { browser, enter, data } = await start(client)
    assert.deepEqual(data, { step: 'code', openedAt: data.openedAt })
    assert.match(browser.setCookies.join(), /Max-Age=600;/)
    const session = await browser.send('GET', '/api/auth/session')
    assert.deepEqual(session.body().data, { step: 'code', openedAt: session.body().data.openedAt })
    assert.deepEqual([...browser.cookies.keys()], ['gadia_session'])
    assert.notInclude(await listKinds(), 'signed_in')
    const former = browser.cookies.get('gadia_session')!

    const done = await enter(code())
    const expected = {
      login: 'paul.martin',
      firstName: 'Paul',
      lastName: 'Martin',
      roles: [],
      actions: [],
      canLend: false,
      elsewhere: [],
      asksDevice: false,
      isShared: false,
    }
    assert.deepEqual(done.body().data, {
      step: 'done',
      openedAt: done.body().data.openedAt,
      ...expected,
    })
    assert.sameMembers([...browser.cookies.keys()], ['gadia_session', 'gadia_device'])
    assert.notEqual(browser.cookies.get('gadia_session'), former)
    assert.isNull(await new SessionService().find(former))
    assert.lengthOf(await Session.all(), 1)
    assert.include(await listKinds(), 'signed_in')
    const devices = await browser.send('GET', '/api/account/sessions')
    devices.assertStatus(200)
  })

  test('closes every other route', async ({ client, assert }) => {
    const account = await createActive()
    await giveRole(account, 'admin')
    const setup = await start(client)
    assert.deepEqual(setup.data, {
      step: 'setup',
      firstName: 'Paul',
      openedAt: setup.data.openedAt,
    })
    await protect(account)
    const pending = await start(client)
    assert.deepEqual(pending.data, { step: 'code', openedAt: pending.data.openedAt })

    const open: string[] = []
    for (const { method, pattern } of listClosedRoutes()) {
      const url = pattern.replace(/:\w+/g, randomUUID())
      const response = await pending.browser.send(method, url)
      if (response.body().error?.code !== 'E_MFA_REQUIRED') open.push(`${method} ${pattern}`)
    }
    assert.sameMembers(open, OPEN)
  })

  test('refuses a wrong code, then one that was already used', async ({ client, assert }) => {
    const { code } = await protect(await createActive())
    const first = await start(client)
    const wrong = await first.enter('000000')
    wrong.assertStatus(401)
    assert.equal(wrong.body().error.code, 'E_WRONG_SECOND_STEP')
    const typed = code()
    const accepted = await first.enter(typed)
    accepted.assertStatus(200)

    const second = await start(client)
    const again = await second.enter(typed)
    again.assertStatus(401)
    const kinds = await listKinds()
    assert.lengthOf(
      kinds.filter((kind) => kind === 'mfa_refused'),
      2
    )
  })

  test('accepts a backup code, and logs it', async ({ client, assert }) => {
    const { backupCodes } = await protect(await createActive())
    const { enter } = await start(client)
    const response = await enter(backupCodes[0])
    response.assertStatus(200)
    assert.include(await listKinds(), 'backup_code_used')
  })

  test('makes those who guess wait, not the person on a known device', async ({
    client,
    assert,
  }) => {
    const { code } = await protect(await createActive())
    const known = await start(client)
    const entered = await known.enter(code())
    entered.assertStatus(200)

    const thief = await start(client)
    const statuses: number[] = []
    for (let index = 0; index < 6; index++) {
      const response = await thief.enter('000000')
      statuses.push(response.status())
      if (response.status() === 429) assert.isAbove(Number(response.header('retry-after')), 60)
    }
    assert.deepEqual(statuses, [401, 401, 401, 401, 401, 429])
    const blocked = await start(client)
    const refused = await blocked.enter(code(1))
    refused.assertStatus(429)

    await known.browser.send('POST', '/api/auth/login', LOGIN)
    const back = await known.enter(code(1))
    back.assertStatus(200)
  })

  test('has to come within ten minutes', async ({ client }) => {
    const account = await createActive()
    const { code } = await protect(account)
    const { browser, enter } = await start(client)
    const createdAt = DateTime.now().minus({ minutes: 9 })
    await Session.query().update({ createdAt: createdAt.toJSDate() })
    const waiting = await browser.send('GET', '/api/auth/session')
    waiting.assertStatus(200)
    await Session.query().update({ createdAt: createdAt.minus({ minutes: 2 }).toJSDate() })
    const late = await enter(code())
    late.assertStatus(401)
    late.assertBodyContains({ error: { code: 'E_SIGNED_OUT' } })
  })

  test('is still asked after a new printed code', async ({ client, assert }) => {
    const account = await createActive()
    const { code: oneTime } = await protect(account)
    const [{ code }] = await new ActivationService().issue([account.id])
    const browser = new TestBrowser(client)
    const activated = await browser.send('POST', '/api/auth/activation', { ...LOGIN, code })
    assert.deepEqual(activated.body().data, {
      step: 'code',
      openedAt: activated.body().data.openedAt,
    })
    const entered = await browser.send('POST', '/api/auth/mfa/code', { code: oneTime() })
    assert.equal(entered.body().data.step, 'done')
  })

  test('must be set up as soon as a role needs it', async ({ client, assert }) => {
    const account = await createActive()
    const { browser, data } = await start(client)
    assert.equal(data.step, 'done')
    await giveRole(account)
    const createdAt = DateTime.now().minus({ days: 1 }).toJSDate()
    await Session.query().update({ createdAt })

    const devices = await browser.send('GET', '/api/account/sessions')
    devices.assertStatus(403)
    const session = await browser.send('GET', '/api/auth/session')
    assert.deepEqual(session.body().data, {
      step: 'setup',
      firstName: 'Paul',
      openedAt: session.body().data.openedAt,
    })
    await protect(account)
    const after = await browser.send('GET', '/api/account/sessions')
    after.assertStatus(200)
  })

  test('does not show a waiting session among the devices', async ({ client, assert }) => {
    const { code } = await protect(await createActive())
    const { browser, enter } = await start(client)
    await enter(code())
    await start(client)
    const devices = await browser.send('GET', '/api/account/sessions')
    assert.lengthOf(devices.body().data, 1)
  })

  test('must be set up to use a right lent by the management', async ({ client }) => {
    const lender = await createActive('Hélène')
    await giveRole(lender)
    const teacher = await createActive()
    await StaffRole.create({ personId: teacher.personId, role: 'school_life', ...PAST })
    const day = today()
    const loan = { actions: ['log.read' as const], from: day, until: day }
    const people = { lenderId: lender.personId, borrowerId: teacher.personId }
    await new DelegationService().lendFrom(day, { ...loan, ...people, source: BROWSER })
    await StaffRole.query().where('personId', teacher.personId).delete()
    await giveTeaching(teacher)
    const { browser } = await start(client)
    const session = await browser.send('GET', '/api/auth/session')
    session.assertBodyContains({ data: { step: 'setup' } })
  })

  test('opens nothing when the waiting session was closed meanwhile', async ({ assert }) => {
    const account = await createActive()
    const { code } = await protect(account)
    const { session } = await new SignInService().signIn({ ...LOGIN, ...BROWSER })
    await new SessionService().closeAll(account.id)
    const finished = new SecondStepService().finish(account, session, code(), BROWSER)
    assert.equal(await outcome(finished), 'E_SIGNED_OUT')
    assert.isEmpty(await Session.all())
  })

  test('ends well while the account is being disabled', async ({ assert }) => {
    const account = await createActive()
    const { code } = await protect(account)
    const { session } = await new SignInService().signIn({ ...LOGIN, ...BROWSER })
    const typed = code()
    const trx = await db.transaction()
    await Account.query({ client: trx }).where('id', account.id).forUpdate()
    const finished = outcome(new SecondStepService().finish(account, session, typed, BROWSER))
    await setTimeout(300)
    await new SessionService().closeAll(account.id, undefined, trx)
    await Account.query({ client: trx }).where('id', account.id).update({ status: 'disabled' })
    await trx.commit()
    assert.equal(await finished, 'E_SIGNED_OUT')
    assert.isEmpty(await Session.all())
  })

  test('counts wrong codes for the whole address', async ({ client, assert }) => {
    await protect(await createActive())
    const browser = new TestBrowser(client, '198.51.100.20')
    await browser.send('POST', '/api/auth/login', LOGIN)
    const countFailures = async () => {
      const failures = limiter.use({ requests: 300, duration: '15 mins' })
      const found = await failures.get(failureKey('198.51.100.20'))
      return found?.consumed ?? 0
    }
    const before = await countFailures()
    await browser.send('POST', '/api/auth/mfa/code', { code: '000000' })
    const after = await countFailures()
    assert.equal(after - before, 1)
  })

  test('has nothing to do once it is done', async ({ client, assert }) => {
    await createActive()
    const { enter } = await start(client)
    const response = await enter('000000')
    response.assertStatus(200)
    assert.equal(response.body().data.step, 'done')
    assert.isEmpty(await db.from('login_attempts'))
  })
})
