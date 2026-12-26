import { DateTime, type DurationLikeObject } from 'luxon'
import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import type { Role } from '#contracts/session'
import type Account from '#models/account'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import Guardianship from '#models/guardianship'
import type Person from '#models/person'
import Session from '#models/session'
import StaffRole from '#models/staff_role'
import Teaching from '#models/teaching'
import AccountService from '#services/account_service'
import { dayBefore, today } from '#services/calendar'
import { rolesOf as heldRolesOf } from '#services/role_service'
import SessionService from '#services/session_service'
import { createPerson, createStructure } from '#tests/helpers/people'
import { createTeaching } from '#tests/helpers/courses'
import { onSchoolDay } from '#tests/helpers/school_day'

const service = new SessionService()
const START = '2020-01-01'

async function rolesOf(person: string, day: string) {
  const held = await heldRolesOf(person, day)
  return held.map(({ role }) => role)
}

async function findClass() {
  const found = await Group.findBy('name', '2de A')
  if (found) return found
  const { classA } = await createStructure()
  return classA
}

async function give(person: Person, role: Role) {
  if (role === 'pupil' || role === 'teacher') {
    const { id: groupId } = await findClass()
    const link = { groupId, startsOn: START }
    return role === 'pupil'
      ? Enrolment.create({ ...link, pupilId: person.id, kind: 'class' })
      : createTeaching({ ...link, teacherId: person.id, subject: 'Maths' })
  }
  if (role === 'guardian') {
    const { id: pupilId } = await createPerson('Léa')
    const { id: groupId } = await findClass()
    await Enrolment.create({ groupId, pupilId, kind: 'class', startsOn: START })
    return Guardianship.create({ pupilId, guardianId: person.id, access: 'full', startsOn: START })
  }
  return StaffRole.create({ personId: person.id, role, startsOn: START })
}

async function createAccount(...roles: Role[]) {
  const person = await createPerson()
  for (const role of roles) await give(person, role)
  const [account] = await new AccountService().create([person.id])
  await account.merge({ status: 'active', passwordHash: 'unused' }).save()
  return { person, account }
}

function open(account: Account, isShared = false) {
  return db.transaction((trx) => service.open(account, { isShared, userAgent: 'Firefox' }, trx))
}

/**
 * Pretends that a session was opened, or used for the last time, earlier
 */
async function age(session: Session, opened: DurationLikeObject, used: DurationLikeObject) {
  const now = DateTime.now()
  await session.merge({ createdAt: now.minus(opened), lastSeenAt: now.minus(used) }).save()
}

test.group('Roles', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('come from the links of the day', async ({ assert }) => {
    const { person } = await createAccount('teacher', 'guardian', 'admin')
    assert.sameMembers(await rolesOf(person.id, '2026-10-01'), ['teacher', 'guardian', 'admin'])
    assert.deepEqual(await rolesOf(person.id, '2019-12-31'), [])

    await Teaching.query().update({ endsOn: '2026-09-30' })
    await Guardianship.query().update({ access: 'none' })
    assert.deepEqual(await rolesOf(person.id, '2026-10-01'), ['admin'])
    assert.sameMembers(await rolesOf(person.id, '2026-09-30'), ['teacher', 'admin'])
  })
})

test.group('SessionService', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('ends after {idle} hours without use, or {total} hours ({name})')
    .with([
      { name: 'pupil', roles: ['pupil'], shared: false, idle: 720, total: 4320 },
      { name: 'guardian', roles: ['guardian'], shared: false, idle: 720, total: 4320 },
      { name: 'nobody', roles: [], shared: false, idle: 720, total: 4320 },
      { name: 'teacher', roles: ['teacher'], shared: false, idle: 168, total: 720 },
      { name: 'both', roles: ['teacher', 'guardian'], shared: false, idle: 168, total: 720 },
      { name: 'supervisor', roles: ['supervisor'], shared: false, idle: 12, total: 168 },
      { name: 'school life', roles: ['school_life'], shared: false, idle: 12, total: 168 },
      { name: 'management', roles: ['management'], shared: false, idle: 12, total: 168 },
      { name: 'admin', roles: ['admin', 'teacher'], shared: false, idle: 12, total: 168 },
      { name: 'shared', roles: ['pupil'], shared: true, idle: 1, total: 12 },
      { name: 'shared admin', roles: ['admin'], shared: true, idle: 1, total: 12 },
    ])
    .run(async ({ assert }, { roles, shared, idle, total }) => {
      const { account } = await createAccount(...(roles as Role[]))
      const isOpenAfter = async (opened: DurationLikeObject, used: DurationLikeObject) => {
        const { token, session } = await open(account, shared)
        await age(session, opened, used)
        const listed = await service.list(account.id)
        const isOpen = (await service.find(token)) !== null
        assert.lengthOf(listed, isOpen ? 1 : 0)
        await Session.query().delete()
        return isOpen
      }
      assert.isTrue(await isOpenAfter({ hours: idle }, { hours: idle, minutes: -1 }))
      assert.isFalse(await isOpenAfter({ hours: idle }, { hours: idle }))
      assert.isTrue(await isOpenAfter({ hours: total, minutes: -1 }, { minutes: 1 }))
      assert.isFalse(await isOpenAfter({ hours: total }, { minutes: 1 }))
    })

  test('follows a role given or removed while it is open', async ({ assert }) => {
    const { person, account } = await createAccount('guardian')
    const { token, session } = await open(account)
    await age(session, { days: 3 }, { days: 1 })
    const role = await give(person, 'management')
    await role.merge({ endsOn: dayBefore(today()) }).save()
    const found = await service.find(token)
    assert.deepEqual(found?.rights.roles, ['guardian'])

    await age(session, { days: 3 }, { days: 1 })
    const admin = await give(person, 'admin')
    assert.isNull(await service.find(token))
    await admin.merge({ endsOn: dayBefore(today()) }).save()
    assert.isNull(await service.find(token))
  })

  test('never stores the token', async ({ assert }) => {
    const { account } = await createAccount()
    const { token, session } = await open(account)
    const { rows } = await db.rawQuery('select sessions::text as line from sessions')
    assert.lengthOf(rows, 1)
    assert.notInclude(rows[0].line, token)
    const found = await service.find(token)
    assert.equal(found?.session.id, session.id)
    for (const wrong of ['', token.slice(1), `${token}a`, 'é'.repeat(10_000), session.tokenHash]) {
      assert.isNull(await service.find(wrong))
    }
  })

  test('stops with a disabled account', async ({ assert }) => {
    const { account } = await createAccount()
    const { token } = await open(account)
    await account.merge({ status: 'disabled' }).save()
    assert.isNull(await service.find(token))
  })

  test('writes the last use every 5 minutes only', async ({ assert }) => {
    const { account } = await createAccount()
    const { token, session } = await open(account)
    const lastSeen = async () => {
      const { lastSeenAt } = await Session.findOrFail(session.id)
      return lastSeenAt.toMillis()
    }

    await age(session, { hours: 1 }, { minutes: 4 })
    const before = await lastSeen()
    await service.find(token)
    assert.equal(await lastSeen(), before)
    await age(session, { hours: 1 }, { minutes: 6 })
    await service.find(token)
    assert.closeTo(await lastSeen(), DateTime.now().toMillis(), 5000)
  })

  test('only closes the sessions of the account', async ({ assert }) => {
    const mine = await createAccount()
    const other = await createAccount()
    const first = await open(mine.account)
    const second = await open(mine.account)
    const foreign = await open(other.account)

    await assert.rejects(() => service.close(mine.account.id, foreign.session.id), /not exist/)
    await service.close(mine.account.id, first.session.id)
    await assert.rejects(() => service.close(mine.account.id, first.session.id), /not exist/)
    const third = await open(mine.account)
    await service.closeAll(mine.account.id, third.session.id)
    assert.isNull(await service.find(second.token))
    assert.isNotNull(await service.find(third.token))
    await service.closeAll(mine.account.id)
    assert.isNull(await service.find(third.token))
    assert.isNotNull(await service.find(foreign.token))
    await service.closeToken(foreign.token)
    assert.isNull(await service.find(foreign.token))
  })
})
