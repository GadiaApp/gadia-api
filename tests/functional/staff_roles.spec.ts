import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { DateTime } from 'luxon'
import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import Account from '#models/account'
import DataAccess from '#models/data_access'
import ExternalIdentity from '#models/external_identity'
import Level from '#models/level'
import Person from '#models/person'
import SecurityEvent from '#models/security_event'
import StaffRole from '#models/staff_role'
import { PASSWORD } from '#tests/helpers/accounts'
import MfaService from '#services/mfa_service'
import { protectPerson } from '#tests/helpers/second_step'
import { TestBrowser } from '#tests/helpers/browser'
import { addGuardian, createFamilies, signInStaff } from '#tests/helpers/family'
import { listAccesses, listEvents } from '#tests/helpers/logs'
import { ADMIN_LOCK } from '#services/last_admin'
import { onSchoolDay } from '#tests/helpers/school_day'
import { createStaff, signInAs } from '#tests/helpers/signed_in'
import { createProvider, linkAccount } from '#tests/helpers/spaces'

const TODAY = '2026-10-01'
const YESTERDAY = '2026-09-30'
const NEW = { firstName: 'Anne', lastName: 'Morel' }

async function setup(client: ApiClient) {
  const school = await createFamilies()
  const admin = await signInStaff(client, 'admin')
  const manager = await signInStaff(client, 'management')
  return { ...school, admin, manager }
}

async function send(browser: TestBrowser, url: string, body: object = {}) {
  const response = await browser.send('POST', url, body)
  const { error } = response.body()
  return error ? error.code : 'done'
}

const give = (browser: TestBrowser, body: object) =>
  send(browser, '/api/staff', { role: 'school_life', from: TODAY, ...body })

async function roleOf(person: Person) {
  return StaffRole.query().where('personId', person.id).orderBy('startsOn', 'desc').firstOrFail()
}

async function end(browser: TestBrowser, person: Person, body: object = {}) {
  const { id } = await roleOf(person)
  return send(browser, `/api/staff/${id}/end`, body)
}

async function isSignedIn(browser: TestBrowser) {
  const response = await browser.send('GET', '/api/auth/session')
  return response.status() === 200
}

test.group('Staff roles | given', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('to someone new, or already known', async ({ client, assert }) => {
    const { admin, remi, classB } = await setup(client)
    const levelIds = [classB.levelId!]
    assert.equal(await give(admin.browser, { person: NEW, levelIds }), 'done')
    assert.equal(await give(admin.browser, { personId: remi.id, role: 'management' }), 'done')
    const response = await admin.browser.send('GET', '/api/staff')
    const rows = response.body().data.map(({ person, role, levels, startsOn, endsOn }: any) => ({
      name: person.lastName,
      role,
      levels: levels.map(({ name }: { name: string }) => name),
      startsOn,
      endsOn,
    }))
    const now = { startsOn: TODAY, endsOn: null }
    assert.includeDeepMembers(rows, [
      { name: 'Morel', role: 'school_life', levels: ['Seconde'], ...now },
      { name: 'Roussel', role: 'management', levels: [], ...now },
    ])
    assert.deepInclude(await listEvents(), {
      kind: 'role_given',
      personId: remi.id,
      actorId: admin.person.id,
    })
  })

  test('with valid dates, levels and people only', async ({ client, assert }) => {
    const { admin, classB } = await setup(client)
    const levelIds = [classB.levelId!]
    const before = await Person.all()
    const person = NEW
    const wrong: [object, string][] = [
      [{ person, role: 'management', levelIds }, 'E_ROLE_LEVELS'],
      [{ person, levelIds: [randomUUID()] }, 'E_LINK_NOT_FOUND'],
      [{ person, from: YESTERDAY }, 'E_LINK_DATES'],
      [{ person, from: '2026-10-05', until: '2026-10-04' }, 'E_LINK_DATES'],
      [{ personId: randomUUID() }, 'E_LINK_NOT_FOUND'],
      [{ person, role: 'teacher' }, 'VALIDATION_ERROR'],
      [{}, 'E_PERSON_CHOICE'],
    ]
    for (const [body, code] of wrong) assert.equal(await give(admin.browser, body), code, code)
    const after = await Person.all()
    assert.equal(after.length, before.length)
  })

  test('once at a time', async ({ client, assert }) => {
    const { admin, remi } = await setup(client)
    const personId = remi.id
    assert.equal(await give(admin.browser, { personId, until: '2026-10-10' }), 'done')
    assert.equal(await give(admin.browser, { personId, from: '2026-10-10' }), 'E_LINK_OVERLAP')
    assert.equal(await give(admin.browser, { personId, from: '2026-10-11' }), 'done')
    assert.equal(await give(admin.browser, { personId, role: 'management' }), 'done')
  })

  test('make the former code and sessions useless', async ({ client, assert }) => {
    const { admin, manager, remi } = await setup(client)
    const father = await signInAs(client, remi.id)
    const response = await manager.browser.send('POST', '/api/accounts/codes', {
      personIds: [remi.id],
    })
    const [{ login, code }] = response.body().data
    assert.equal(await give(admin.browser, { personId: remi.id, from: '2026-12-01' }), 'done')
    assert.isFalse(await isSignedIn(father))
    const check = await father.send('POST', '/api/auth/activation/check', { login, code })
    assert.notEqual(check.status(), 200)
  })

  test('ask for a new password, unless they already work here', async ({ client, assert }) => {
    const { admin, manager, remi } = await setup(client)
    await signInAs(client, remi.id)
    const accountOf = ({ id }: Person) => Account.findByOrFail('personId', id)
    const { login } = await accountOf(remi)
    const signIn = async () => {
      const browser = new TestBrowser(client)
      const body = { login, password: PASSWORD }
      const response = await browser.send('POST', '/api/auth/login', body)
      return response.status()
    }
    await protectPerson(remi.id)
    const provider = await createProvider()
    const account = await accountOf(remi)
    await linkAccount(account.id, provider.id)
    assert.equal(await signIn(), 200)
    assert.equal(await give(admin.browser, { personId: remi.id }), 'done')
    assert.equal(await signIn(), 401)
    const { id, status, passwordHash } = await accountOf(remi)
    assert.isFalse(await new MfaService().isProtected(id))
    assert.isNull(await ExternalIdentity.findBy('accountId', id))
    assert.deepEqual({ status, passwordHash }, { status: 'pending', passwordHash: null })

    await give(admin.browser, { personId: manager.person.id })
    const kept = await accountOf(manager.person)
    assert.equal(kept.status, 'active')
  })

  test('wait for an activation that is not over', async ({ client, assert }) => {
    const { admin, remi } = await setup(client)
    await signInAs(client, remi.id)
    const pending = { status: 'pending' as const, passwordHash: null }
    await Account.query().where('personId', remi.id).update(pending)

    const activation = await db.transaction()
    const chosen = { status: 'active', password_hash: 'chosen by someone else' }
    await activation.from('accounts').where('person_id', remi.id).update(chosen)
    const giving = give(admin.browser, { personId: remi.id })
    await delay(500)
    await activation.commit()

    assert.equal(await giving, 'done')
    const { status, passwordHash } = await Account.findByOrFail('personId', remi.id)
    assert.deepEqual({ status, passwordHash }, pending)
  })

  test('neither given to the own family, nor ended', async ({ client, assert }) => {
    const { admin, lea, marc } = await setup(client)
    await addGuardian(admin.person, lea)
    const father = await signInAs(client, marc.id)
    const later = { personId: marc.id, from: '2099-12-31' }
    assert.equal(await give(admin.browser, later), 'E_OWN_FAMILY')
    await StaffRole.create({ personId: marc.id, role: 'school_life', startsOn: TODAY })
    assert.equal(await end(admin.browser, marc), 'E_OWN_FAMILY')
    assert.isTrue(await isSignedIn(father))
    const refusals = await DataAccess.query().where('isRefused', true)
    assert.deepEqual(
      refusals.map(({ targetId }) => targetId),
      [marc.id, marc.id]
    )
  })

  test('leave a disabled account disabled', async ({ client, assert }) => {
    const { admin, remi } = await setup(client)
    await signInAs(client, remi.id)
    await Account.query().where('personId', remi.id).update({ status: 'disabled' })
    await give(admin.browser, { personId: remi.id })
    const account = await Account.findByOrFail('personId', remi.id)
    assert.equal(account.status, 'disabled')
    assert.isNull(account.passwordHash)
  })

  test('only by an administrator', async ({ client, assert }) => {
    const { manager, admin, remi } = await setup(client)
    assert.equal(await give(manager.browser, { personId: remi.id }), 'E_RIGHT_MISSING')
    assert.equal(await end(manager.browser, admin.person), 'E_RIGHT_MISSING')
    const list = await manager.browser.send('GET', '/api/staff')
    assert.equal(list.status(), 403)
  })
})

test.group('Staff roles | alerts', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('tell the roles given in the last thirty days', async ({ client, assert }) => {
    const { admin, manager } = await setup(client)
    const read = async () => {
      const response = await manager.browser.send('GET', '/api/staff/alerts')
      return response.body().data.map(({ role, person }: any) => ({ role, personId: person.id }))
    }
    assert.deepEqual(await read(), [])

    await give(admin.browser, { personId: admin.person.id, role: 'management' })
    assert.isTrue(await isSignedIn(admin.browser))
    assert.deepEqual(await read(), [{ role: 'management', personId: admin.person.id }])

    const events = () => SecurityEvent.query().where('personId', admin.person.id)
    const age = (days: number) =>
      events().update({ createdAt: DateTime.now().minus({ days }).toJSDate() })
    await age(29)
    assert.lengthOf(await read(), 1)
    await age(31)
    assert.lengthOf(await read(), 0)
  })

  test('tell who gave a role to someone else', async ({ client, assert }) => {
    const { admin, manager, remi } = await setup(client)
    await give(admin.browser, { person: NEW, role: 'management' })
    await give(admin.browser, { personId: remi.id })
    const response = await manager.browser.send('GET', '/api/staff/alerts')
    const alerts = response.body().data.map(({ role, person, actor }: any) => ({
      role,
      name: person.lastName,
      actorId: actor.id,
    }))
    assert.sameDeepMembers(alerts, [
      { role: 'management', name: 'Morel', actorId: admin.person.id },
      { role: 'school_life', name: remi.lastName, actorId: admin.person.id },
    ])
  })

  test('are not logged as a reading of the log', async ({ client, assert }) => {
    const { manager } = await setup(client)
    await manager.browser.send('GET', '/api/staff/alerts')
    const [line] = await listAccesses()
    assert.containsSubset(line, { action: 'log.read', targetKind: 'alerts' })
  })
})

test.group('Staff roles | ended', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('at once, whenever they started', async ({ client, assert }) => {
    const { admin } = await setup(client)
    const level = await Level.firstOrFail()
    const starts = { [YESTERDAY]: YESTERDAY, [TODAY]: null, '2026-10-02': null }
    for (const [startsOn, endsOn] of Object.entries(starts)) {
      const person = await createStaff('school_life', [level.id])
      await StaffRole.query().where('personId', person.id).update({ startsOn })
      const browser = await signInAs(client, person.id)
      assert.equal(await end(admin.browser, person), 'done')
      const left = await StaffRole.findBy('personId', person.id)
      assert.equal(left?.endsOn ?? null, endsOn, startsOn)
      assert.isFalse(await isSignedIn(browser))
    }
  })

  test('on a day, without signing anyone out', async ({ client, assert }) => {
    const { admin, manager } = await setup(client)
    const { person, browser } = manager
    assert.equal(await end(admin.browser, person, { on: YESTERDAY }), 'E_LINK_DATES')
    assert.equal(await end(admin.browser, person, { on: '2026-10-20' }), 'done')
    assert.isTrue(await isSignedIn(browser))
    assert.equal(await end(admin.browser, person, { on: '2026-10-21' }), 'E_LINK_DATES')
    assert.equal(await end(admin.browser, person, { on: '2026-10-10' }), 'done')
    const { endsOn } = await roleOf(person)
    assert.equal(endsOn, '2026-10-10')
    assert.equal(await end(admin.browser, person), 'done')
    assert.equal(await end(admin.browser, person), 'E_LINK_NOT_FOUND')
  })
})

test.group('Staff roles | last administrator', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('cannot leave without another one', async ({ client, assert }) => {
    const { admin } = await setup(client)
    const leave = (body?: object) => end(admin.browser, admin.person, body)
    assert.equal(await leave(), 'E_LAST_ADMIN')
    assert.equal(await leave({ on: '2026-12-31' }), 'E_LAST_ADMIN')

    const second = await createStaff('admin')
    assert.equal(await leave(), 'E_LAST_ADMIN', 'without an account')
    await signInAs(client, second.id)
    await Account.query().where('personId', second.id).update({ status: 'pending' })
    assert.equal(await leave(), 'E_LAST_ADMIN', 'not activated')
    await Account.query().where('personId', second.id).update({ status: 'active' })
    const role = await roleOf(second)
    await role.merge({ endsOn: '2026-12-31' }).save()
    assert.equal(await leave(), 'E_LAST_ADMIN', 'with a last day')
    await role.merge({ startsOn: '2026-10-02', endsOn: null }).save()
    assert.equal(await leave(), 'E_LAST_ADMIN', 'not started')
    await role.merge({ startsOn: TODAY }).save()
    assert.equal(await leave(), 'done')
  })

  test('does not block the other changes', async ({ client, assert }) => {
    const { admin, manager } = await setup(client)
    const held = await roleOf(admin.person)
    await held.merge({ endsOn: '2026-12-31' }).save()
    assert.equal(await end(admin.browser, manager.person), 'done')
  })

  test('stays when two of them act together', async ({ client, assert }) => {
    const disable = (browser: TestBrowser, { id }: Person) =>
      send(browser, `/api/people/${id}/account/disable`)
    const pairs = [
      [end, end],
      [end, disable],
      [disable, disable],
    ]
    for (const [first, second] of pairs) {
      await db.rawQuery('truncate people cascade')
      const one = await signInStaff(client, 'admin')
      const two = await signInStaff(client, 'admin')
      const gate = await db.transaction()
      await gate.rawQuery('select pg_advisory_xact_lock(?)', [ADMIN_LOCK])
      const requests = Promise.all([
        first(one.browser, two.person),
        second(two.browser, one.person),
      ])
      await delay(500)
      await gate.commit()
      const results = await requests
      assert.sameMembers(results, ['done', 'E_LAST_ADMIN'])
      const { rows } = await db.rawQuery(
        `select count(*)::int as total from staff_roles join accounts using (person_id)
         where status = 'active' and ends_on is null`
      )
      assert.equal(rows[0].total, 1, results.join())
    }
  })
})
