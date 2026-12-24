import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import Enrolment from '#models/enrolment'
import Guardianship, { type GuardianAccess } from '#models/guardianship'
import EnrolmentService from '#services/enrolment_service'
import GuardianshipService from '#services/guardianship_service'
import { createPerson, createStructure } from '#tests/helpers/people'
import { createReferenceSchool } from '#tests/helpers/school'

const service = new EnrolmentService()
const START = '2026-09-01'
const END = '2027-08-31'

/**
 * Returns the code of the refusal, or "accepted".
 */
async function outcome(write: Promise<unknown>) {
  return write.then(
    () => 'accepted',
    (error) => error.code
  )
}

/**
 * Lists the groups of a pupil as "name first-day last-day".
 */
async function history(pupilId: string, kind: 'class' | 'group' = 'class') {
  const rows = await Enrolment.query().where({ pupilId, kind }).preload('group').orderBy('startsOn')
  return rows.map((row) => `${row.group.name} ${row.startsOn} ${row.endsOn}`)
}

test.group('Enrolments', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('ends with the school year by default', async ({ assert }) => {
    const { classA } = await createStructure()
    const { id: pupilId } = await createPerson()
    await service.enrol({ pupilId, groupId: classA.id, from: START })
    assert.deepEqual(await history(pupilId), [`2de A ${START} ${END}`])
  })

  test('refuses dates outside the school year', async ({ assert }) => {
    const { classA } = await createStructure()
    const { id: pupilId } = await createPerson()
    const enrol = (from: string, until?: string) =>
      outcome(service.enrol({ pupilId, groupId: classA.id, from, until }))
    assert.equal(await enrol('2026-08-31'), 'E_LINK_DATES')
    assert.equal(await enrol(START, '2027-09-01'), 'E_LINK_DATES')
    assert.equal(await enrol('2026-10-02', '2026-10-01'), 'E_LINK_DATES')
    assert.deepEqual(await history(pupilId), [])
  })

  test('refuses an unknown pupil or group', async ({ assert }) => {
    const { classA } = await createStructure()
    const { id: pupilId } = await createPerson()
    const enrol = (pupil: string, groupId: string) =>
      outcome(service.enrol({ pupilId: pupil, groupId, from: START }))
    assert.equal(await enrol(randomUUID(), classA.id), 'E_LINK_NOT_FOUND')
    assert.equal(await enrol(pupilId, randomUUID()), 'E_LINK_NOT_FOUND')
  })

  test('refuses a second class', async ({ assert }) => {
    const { classA, classB } = await createStructure()
    const { id: pupilId } = await createPerson()
    await service.enrol({ pupilId, groupId: classA.id, from: START })
    const second = service.enrol({ pupilId, groupId: classB.id, from: '2026-10-01' })
    assert.equal(await outcome(second), 'E_LINK_OVERLAP')
  })

  test('leaves a group after its last day', async ({ assert }) => {
    const { group: spanish } = await createStructure()
    const { id: pupilId } = await createPerson()
    const link = { pupilId, groupId: spanish.id }
    await service.enrol({ ...link, from: START })
    await service.leave({ ...link, on: '2026-12-18' })
    assert.deepEqual(await history(pupilId, 'group'), [`Espagnol 1 ${START} 2026-12-18`])
    assert.equal(await outcome(service.leave({ ...link, on: '2027-01-10' })), 'E_LINK_NOT_FOUND')
  })

  test('changes class without a gap, and keeps the groups', async ({ assert }) => {
    const { classA, classB, group: spanish } = await createStructure()
    const { id: pupilId } = await createPerson()
    await service.enrol({ pupilId, groupId: classA.id, from: START })
    await service.enrol({ pupilId, groupId: spanish.id, from: START })

    await service.changeClass({ pupilId, groupId: classB.id, from: '2026-11-11' })
    assert.deepEqual(await history(pupilId), [
      `2de A ${START} 2026-11-10`,
      `2de B 2026-11-11 ${END}`,
    ])
    assert.deepEqual(await history(pupilId, 'group'), [`Espagnol 1 ${START} ${END}`])
  })

  test('keeps the last day of a pupil who is leaving', async ({ assert }) => {
    const { classA, classB } = await createStructure()
    const { id: pupilId } = await createPerson()
    await service.enrol({ pupilId, groupId: classA.id, from: START })
    await service.leave({ pupilId, groupId: classA.id, on: '2026-12-31' })
    await service.changeClass({ pupilId, groupId: classB.id, from: '2026-11-11' })
    assert.deepEqual(await history(pupilId), [
      `2de A ${START} 2026-11-10`,
      '2de B 2026-11-11 2026-12-31',
    ])
  })

  test('replaces a class on its first day', async ({ assert }) => {
    const { classA, classB } = await createStructure()
    const { id: pupilId } = await createPerson()
    await service.enrol({ pupilId, groupId: classA.id, from: START })
    await service.changeClass({ pupilId, groupId: classB.id, from: START })
    assert.deepEqual(await history(pupilId), [`2de B ${START} ${END}`])
  })

  test('does nothing when the pupil is already in the class', async ({ assert }) => {
    const { classA } = await createStructure()
    const { id: pupilId } = await createPerson()
    await service.enrol({ pupilId, groupId: classA.id, from: START })
    await service.changeClass({ pupilId, groupId: classA.id, from: '2026-11-11' })
    assert.deepEqual(await history(pupilId), [`2de A ${START} ${END}`])
  })

  test('only changes class for a class', async ({ assert }) => {
    const { classA, group: spanish } = await createStructure()
    const { id: pupilId } = await createPerson()
    await service.enrol({ pupilId, groupId: classA.id, from: START })
    const change = service.changeClass({ pupilId, groupId: spanish.id, from: '2026-11-11' })
    assert.equal(await outcome(change), 'E_LINK_NOT_FOUND')
    assert.deepEqual(await history(pupilId), [`2de A ${START} ${END}`])
  })

  test('keeps a later change that is already planned', async ({ assert }) => {
    const { classA, classB } = await createStructure()
    const { id: pupilId } = await createPerson()
    await service.enrol({ pupilId, groupId: classA.id, from: START })
    await service.changeClass({ pupilId, groupId: classB.id, from: '2027-01-01' })
    await service.changeClass({ pupilId, groupId: classB.id, from: '2026-11-11' })
    assert.deepEqual(await history(pupilId), [
      `2de A ${START} 2026-11-10`,
      '2de B 2026-11-11 2026-12-31',
      `2de B 2027-01-01 ${END}`,
    ])
  })

  test('changes nothing after a refusal', async ({ assert, cleanup }) => {
    const { classA, classB } = await createStructure()
    const { id: pupilId } = await createPerson()
    await service.enrol({ pupilId, groupId: classB.id, from: '2027-01-01' })
    const before = await history(pupilId)

    const trx = await db.transaction()
    cleanup(async () => {
      if (!trx.isCompleted) await trx.rollback()
    })
    const change = service.changeClass({ pupilId, groupId: classA.id, from: '2026-11-11' }, trx)
    assert.equal(await outcome(change), 'E_LINK_OVERLAP')
    await trx.commit()
    assert.deepEqual(await history(pupilId), before)
  })

  test('gives one class after two changes at the same time', async ({ assert }) => {
    const { classA, classB } = await createStructure()
    const { id: pupilId } = await createPerson()
    await service.enrol({ pupilId, groupId: classA.id, from: START })
    const change = () =>
      outcome(service.changeClass({ pupilId, groupId: classB.id, from: '2026-11-11' }))
    assert.deepEqual(await Promise.all([change(), change()]), ['accepted', 'accepted'])
    assert.deepEqual(await history(pupilId), [
      `2de A ${START} 2026-11-10`,
      `2de B 2026-11-11 ${END}`,
    ])
  })
})

test.group('Guardianships', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  const guardians = new GuardianshipService()

  async function createFamily() {
    const { id: pupilId } = await createPerson()
    const { id: guardianId } = await createPerson('Anne')
    const set = (access: GuardianAccess, from: string) =>
      guardians.setAccess({ pupilId, guardianId, access, from })
    const periods = async () => {
      const rows = await Guardianship.query().where({ pupilId }).orderBy('startsOn')
      return rows.map((row) => `${row.access} ${row.startsOn} ${row.endsOn}`)
    }
    return { pupilId, guardianId, set, periods }
  }

  test('keeps the history of the access', async ({ assert }) => {
    const { set, periods } = await createFamily()
    await set('full', '2026-09-01')
    await set('none', '2026-10-01')
    await set('none', '2026-10-15')
    await set('full', '2026-12-01')
    assert.deepEqual(await periods(), [
      'full 2026-09-01 2026-09-30',
      'none 2026-10-01 2026-11-30',
      'full 2026-12-01 null',
    ])
  })

  test('corrects the access on its first day', async ({ assert }) => {
    const { set, periods } = await createFamily()
    await set('full', '2026-09-01')
    await set('follow', '2026-09-01')
    assert.deepEqual(await periods(), ['follow 2026-09-01 null'])
  })

  test('keeps a planned end', async ({ assert }) => {
    const { pupilId, guardianId, set, periods } = await createFamily()
    const link = { pupilId, guardianId, startsOn: '2026-09-01', endsOn: '2027-01-31' }
    await Guardianship.create({ ...link, access: 'full' })
    await set('follow', '2026-10-01')
    assert.deepEqual(await periods(), [
      'full 2026-09-01 2026-09-30',
      'follow 2026-10-01 2027-01-31',
    ])
  })

  test('refuses a change that a planned period would undo', async ({ assert }) => {
    const { set, periods } = await createFamily()
    await set('follow', '2026-09-01')
    await set('full', '2027-02-01')
    const before = await periods()
    assert.equal(await outcome(set('full', '2026-10-01')), 'E_LINK_OVERLAP')
    assert.equal(await outcome(set('follow', '2026-10-01')), 'E_LINK_OVERLAP')
    assert.deepEqual(await periods(), before)
  })

  test('removes the access for good, planned periods included', async ({ assert }) => {
    const { set, periods } = await createFamily()
    await set('follow', '2026-09-01')
    await set('full', '2027-02-01')
    await set('none', '2026-12-23')
    assert.deepEqual(await periods(), ['follow 2026-09-01 2026-12-22', 'none 2026-12-23 null'])
  })

  test('extends a removal that had an end', async ({ assert }) => {
    const { set, periods } = await createFamily()
    await set('none', '2026-09-01')
    await set('full', '2027-02-01')
    await set('none', '2026-10-01')
    assert.deepEqual(await periods(), ['none 2026-09-01 null'])
  })

  test('refuses a period that covers a later one', async ({ assert }) => {
    const { set, periods } = await createFamily()
    await set('full', '2026-10-01')
    assert.equal(await outcome(set('follow', '2026-09-01')), 'E_LINK_OVERLAP')
    assert.deepEqual(await periods(), ['full 2026-10-01 null'])
  })

  test('refuses an unknown person or the pupil', async ({ assert }) => {
    const { pupilId, guardianId } = await createFamily()
    const set = (pupil: string, guardian: string) =>
      outcome(
        guardians.setAccess({
          pupilId: pupil,
          guardianId: guardian,
          access: 'full',
          from: START,
        })
      )
    assert.equal(await set(pupilId, pupilId), 'E_LINK_SELF')
    assert.equal(await set(randomUUID(), guardianId), 'E_LINK_NOT_FOUND')
    assert.equal(await set(pupilId, randomUUID()), 'E_LINK_NOT_FOUND')
  })
})

test.group('Reference school', (group) => {
  group.each.setup(() => testUtils.db().truncate())

  test('links the people of the reference cases', async ({ assert }) => {
    const { martin, paul, lea } = await createReferenceSchool()
    assert.deepEqual(await history(paul.id), [`1re A ${START} ${END}`])
    assert.deepEqual(await history(lea.id), [`2de B ${START} ${END}`])
    const wards = await Guardianship.query().where({ guardianId: martin.id, access: 'full' })
    assert.sameMembers(
      wards.map(({ pupilId }) => pupilId),
      [paul.id, lea.id]
    )
  })
})
