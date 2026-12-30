import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import { GADIA } from '#contracts/sign_in'
import Enrolment from '#models/enrolment'
import Level from '#models/level'
import Group from '#models/group'
import Guardianship from '#models/guardianship'
import SchoolYear from '#models/school_year'
import EnrolmentService from '#services/enrolment_service'
import RightsService from '#services/rights_service'
import { createTeaching } from '#tests/helpers/courses'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import { lendRights } from '#tests/helpers/loans'
import { listAccesses } from '#tests/helpers/logs'
import { createPerson } from '#tests/helpers/people'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'

const START = '2026-09-01'
const END = '2027-08-31'
const LEFT = '2026-09-20'
const NEXT = { name: '2027-2028', startsOn: '2027-09-10', endsOn: '2028-08-31' }

async function setup(client: ApiClient) {
  const school = await createFamilies()
  const spanish = await Group.findByOrFail('name', 'Espagnol 1')
  const enrolments = new EnrolmentService()
  await enrolments.enrol({ pupilId: school.lea.id, groupId: spanish.id, from: START })
  const { person, browser } = await signInStaff(client, 'management')
  const leave = (pupilIds: string[], lastDay = LEFT) =>
    dataOf(browser, 'POST', '/api/departures', { pupilIds, lastDay })
  return { ...school, spanish, browser, manager: person, leave }
}

async function linksOf(pupilId: string) {
  const links = await Enrolment.query().where({ pupilId }).preload('group').orderBy('startsOn')
  return links.map(({ group, startsOn, endsOn }) => [group.name, startsOn, endsOn])
}

async function addNextClass() {
  const { id: schoolYearId } = await SchoolYear.create(NEXT)
  return Group.create({ schoolYearId, kind: 'class', name: '1re B' })
}

async function isShown(reader: string, pupilId: string, day: string) {
  const rights = await new RightsService().load(reader, day, GADIA)
  return (await rights.explain('pupil.identity', pupilId)) !== null
}

test.group('Departures', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('end the class and every group together', async ({ client, assert }) => {
    const { lea, paul, leave } = await setup(client)
    await leave([lea.id, paul.id])
    assert.sameDeepMembers(await linksOf(lea.id), [
      ['2de B', START, LEFT],
      ['Espagnol 1', START, LEFT],
    ])
    assert.deepEqual(await linksOf(paul.id), [['1re A', START, LEFT]])
    const lines = await listAccesses()
    for (const { id } of [lea, paul]) {
      const line = lines.find(({ targetId }) => targetId === id)
      assert.containsSubset(line, { action: 'pupil.enrol', targetKind: 'pupil' })
    }
  })

  test('hide the pupil from the teachers of their groups', async ({ client, assert }) => {
    const { lea, spanish, leave } = await setup(client)
    const teacher = await createPerson('Inès', 'Prof')
    await createTeaching({
      teacherId: teacher.id,
      groupId: spanish.id,
      subject: 'Espagnol',
      startsOn: START,
    })
    assert.isTrue(await isShown(teacher.id, lea.id, '2026-10-01'))
    await leave([lea.id])
    assert.isTrue(await isShown(teacher.id, lea.id, LEFT))
    assert.isFalse(await isShown(teacher.id, lea.id, '2026-09-21'))
  })

  test('drop what starts later, the next year included', async ({ client, assert }) => {
    const { lea, spanish, leave } = await setup(client)
    const { id: groupId } = await addNextClass()
    const service = new EnrolmentService()
    await service.enrol({ pupilId: lea.id, groupId, from: NEXT.startsOn })
    await service.leave({ pupilId: lea.id, groupId: spanish.id, on: '2026-09-10' })
    await service.enrol({ pupilId: lea.id, groupId: spanish.id, from: '2027-01-04' })
    await leave([lea.id])
    assert.sameDeepMembers(await linksOf(lea.id), [
      ['2de B', START, LEFT],
      ['Espagnol 1', START, '2026-09-10'],
    ])
  })

  test('apply to everybody or to nobody', async ({ client, assert }) => {
    const { browser, lea, marc } = await setup(client)
    const url = '/api/departures'
    const wrong = { pupilIds: [lea.id, marc.id], lastDay: LEFT }
    assert.equal(await codeOf(browser, 'POST', url, wrong), 'E_PERSON_NOT_FOUND')
    const late = await createPerson('Zoé', 'Tardive')
    const { groupId } = await Enrolment.findByOrFail('pupilId', lea.id)
    await new EnrolmentService().enrol({ pupilId: late.id, groupId, from: '2026-11-02' })
    const early = { pupilIds: [lea.id, late.id], lastDay: LEFT }
    assert.equal(await codeOf(browser, 'POST', url, early), 'E_LAST_ENROLMENT')
    const outside = { pupilIds: [lea.id], lastDay: '2028-01-10' }
    assert.equal(await codeOf(browser, 'POST', url, outside), 'E_OUT_OF_YEAR')
    for (const [, , endsOn] of await linksOf(lea.id)) assert.equal(endsOn, END)
  })

  test('refuse a teacher, and the own child of a manager', async ({ client, assert }) => {
    const { browser, manager, lea } = await setup(client)
    await Guardianship.create({
      guardianId: manager.id,
      pupilId: lea.id,
      access: 'none',
      startsOn: START,
    })
    const body = { pupilIds: [lea.id], lastDay: LEFT }
    assert.equal(await codeOf(browser, 'POST', '/api/departures', body), 'E_OWN_FAMILY')
    const { browser: admin } = await signInStaff(client, 'admin')
    for (const url of ['/api/departures', '/api/departures/cancel']) {
      assert.equal(await codeOf(admin, 'POST', url, body), 'E_RIGHT_MISSING')
    }
  })

  test('are undone until the end of the year', async ({ client, assert }) => {
    const { browser, lea, spanish, leave } = await setup(client)
    const cancel = (pupilIds: string[]) =>
      codeOf(browser, 'POST', '/api/departures/cancel', { pupilIds })
    assert.equal(await cancel([lea.id]), 'E_CHANGED_MEANWHILE')
    const service = new EnrolmentService()
    await service.leave({ pupilId: lea.id, groupId: spanish.id, on: '2026-09-10' })
    await leave([lea.id])
    const file = await dataOf(browser, 'GET', `/api/pupils/${lea.id}`)
    assert.equal(file.departure, LEFT)
    await dataOf(browser, 'POST', '/api/departures/cancel', { pupilIds: [lea.id] })
    assert.sameDeepMembers(await linksOf(lea.id), [
      ['2de B', START, END],
      ['Espagnol 1', START, '2026-09-10'],
    ])
    const after = await dataOf(browser, 'GET', `/api/pupils/${lea.id}`)
    assert.isNull(after.departure)
  })

  test('give back every date and every group when undone', async ({ client, assert }) => {
    const { browser, lea, spanish, leave } = await setup(client)
    const { id: groupId } = await addNextClass()
    const service = new EnrolmentService()
    await service.enrol({ pupilId: lea.id, groupId, from: NEXT.startsOn })
    await service.leave({ pupilId: lea.id, groupId: spanish.id, on: '2026-12-18' })
    await service.enrol({ pupilId: lea.id, groupId: spanish.id, from: '2027-03-01' })
    const before = await linksOf(lea.id)
    await leave([lea.id])
    assert.lengthOf(await linksOf(lea.id), 2)
    await dataOf(browser, 'POST', '/api/departures/cancel', { pupilIds: [lea.id] })
    assert.sameDeepMembers(await linksOf(lea.id), before)
  })

  test('can be moved to a later day, or to the last day of the year', async ({
    client,
    assert,
  }) => {
    const { browser, lea, leave } = await setup(client)
    const { id: groupId } = await addNextClass()
    await new EnrolmentService().enrol({ pupilId: lea.id, groupId, from: NEXT.startsOn })
    await leave([lea.id])
    await leave([lea.id], '2026-11-10')
    for (const [, , endsOn] of await linksOf(lea.id)) assert.equal(endsOn, '2026-11-10')
    await leave([lea.id], END)
    assert.lengthOf(await linksOf(lea.id), 2)
    const file = await dataOf(browser, 'GET', `/api/pupils/${lea.id}`)
    assert.equal(file.departure, END)
    await dataOf(browser, 'POST', '/api/departures/cancel', { pupilIds: [lea.id] })
    assert.lengthOf(await linksOf(lea.id), 3)
  })

  test('refuse a day when the pupil had no class yet', async ({ client, assert }) => {
    const { browser, lea } = await setup(client)
    await Enrolment.query().where({ pupilId: lea.id }).update({ startsOn: '2026-09-08' })
    const body = { pupilIds: [lea.id], lastDay: '2026-09-05' }
    assert.equal(await codeOf(browser, 'POST', '/api/departures', body), 'E_LAST_ENROLMENT')
  })

  test('limit a group that the pupil joins before they leave', async ({ client, assert }) => {
    const { browser, lea, leave } = await setup(client)
    const { schoolYearId } = await Group.findByOrFail('name', '2de B')
    const { id: groupId } = await Group.create({ schoolYearId, kind: 'group', name: 'Soutien' })
    await leave([lea.id], '2026-12-18')
    const joined = { pupilIds: [lea.id], from: '2026-11-03' }
    await dataOf(browser, 'POST', `/api/groups/${groupId}/pupils`, joined)
    assert.deepInclude(await linksOf(lea.id), ['Soutien', '2026-11-03', '2026-12-18'])
    await dataOf(browser, 'POST', '/api/departures/cancel', { pupilIds: [lea.id] })
    assert.deepInclude(await linksOf(lea.id), ['Soutien', '2026-11-03', END])
  })

  test('keep a move that was planned, even after another one', async ({ client, assert }) => {
    const { browser, lea, leave } = await setup(client)
    const { id: former, schoolYearId } = await Group.findByOrFail('name', '2de B')
    const [second, third] = await Group.createMany([
      { schoolYearId, kind: 'class', name: '2de C' },
      { schoolYearId, kind: 'class', name: '2de D' },
    ])
    const service = new EnrolmentService()
    await service.changeClass({ pupilId: lea.id, groupId: third.id, from: '2027-01-11' })
    await leave([lea.id], '2026-12-18')
    const move = { fromId: former, toId: second.id, pupilIds: [lea.id], on: '2026-11-03' }
    await dataOf(browser, 'POST', '/api/class-changes', move)
    assert.deepInclude(await linksOf(lea.id), ['2de C', '2026-11-03', '2026-12-18'])
    await dataOf(browser, 'POST', '/api/departures/cancel', { pupilIds: [lea.id] })
    const links = await linksOf(lea.id)
    assert.deepInclude(links, ['2de B', START, '2026-11-02'])
    assert.deepInclude(links, ['2de C', '2026-11-03', '2027-01-10'])
    assert.deepInclude(links, ['2de D', '2027-01-11', END])
  })

  test('give back a group that the pupil left, then joined again', async ({ client, assert }) => {
    const { browser, lea, spanish, leave } = await setup(client)
    await new EnrolmentService().leave({ pupilId: lea.id, groupId: spanish.id, on: '2026-11-02' })
    await leave([lea.id], '2026-12-18')
    const joined = { pupilIds: [lea.id], from: '2026-11-03' }
    await dataOf(browser, 'POST', `/api/groups/${spanish.id}/pupils`, joined)
    assert.deepInclude(await linksOf(lea.id), ['Espagnol 1', START, '2026-12-18'])
    await dataOf(browser, 'POST', '/api/departures/cancel', { pupilIds: [lea.id] })
    assert.deepInclude(await linksOf(lea.id), ['Espagnol 1', START, END])
  })

  test('must be cancelled before a place in the next year', async ({ client, assert }) => {
    const { browser, lea, leave } = await setup(client)
    const { id } = await addNextClass()
    await leave([lea.id], '2026-12-18')
    const next = { pupilIds: [lea.id], from: NEXT.startsOn }
    const url = `/api/groups/${id}/pupils`
    assert.equal(await codeOf(browser, 'POST', url, next), 'E_DEPARTURE_AHEAD')
  })

  test('are forgotten when the pupil comes back', async ({ client, assert }) => {
    const { browser, lea, leave } = await setup(client)
    await leave([lea.id])
    const { id } = await Group.findByOrFail('name', '1re A')
    const back = { pupilIds: [lea.id], from: '2027-01-04' }
    await dataOf(browser, 'POST', `/api/groups/${id}/pupils`, back)
    assert.deepInclude(await linksOf(lea.id), ['1re A', '2027-01-04', END])
    const file = await dataOf(browser, 'GET', `/api/pupils/${lea.id}`)
    assert.isNull(file.departure)
  })

  test('belong to whoever follows the class of the pupil', async ({ client, assert }) => {
    const { lea, leave } = await setup(client)
    const { id: levelId } = await Level.create({ name: 'Première', position: 9 })
    const next = await addNextClass()
    await next.merge({ levelId }).save()
    await new EnrolmentService().enrol({
      pupilId: lea.id,
      groupId: next.id,
      from: NEXT.startsOn,
    })
    const { browser: limited } = await signInStaff(client, 'school_life', [levelId])
    const body = { pupilIds: [lea.id], lastDay: LEFT }
    assert.equal(await codeOf(limited, 'POST', '/api/departures', body), 'E_PERSON_NOT_FOUND')
    await Group.query().where('name', '2de B').update({ levelId })
    assert.isNull(await codeOf(limited, 'POST', '/api/departures', body))
    await leave([lea.id])
  })

  test('leave a line for each group', async ({ client, assert }) => {
    const { lea, spanish, leave } = await setup(client)
    await leave([lea.id])
    const lines = await listAccesses()
    assert.include(
      lines.map(({ targetId }) => targetId),
      spanish.id
    )
  })

  test('take the pupil off the list of those to place', async ({ client, assert }) => {
    const { browser, lea, leave } = await setup(client)
    const { schoolYearId } = await addNextClass()
    const toPlace = async () => {
      const pupils = await dataOf(browser, 'GET', `/api/years/${schoolYearId}/unplaced-pupils`)
      return pupils.map(({ id }: { id: string }) => id)
    }
    assert.include(await toPlace(), lea.id)
    await leave([lea.id], '2026-12-18')
    assert.notInclude(await toPlace(), lea.id)
  })

  test('wait for each other', async ({ client, assert }) => {
    const { browser, lea, paul, leave } = await setup(client)
    await leave([lea.id, paul.id])
    const cancel = { pupilIds: [paul.id, lea.id] }
    const later = { pupilIds: [lea.id, paul.id], lastDay: '2026-11-10' }
    const codes = await Promise.all([
      codeOf(browser, 'POST', '/api/departures/cancel', cancel),
      codeOf(browser, 'POST', '/api/departures', later),
      codeOf(browser, 'POST', '/api/departures', later),
    ])
    assert.isTrue(codes.every((code) => code === null))
    const links = await linksOf(lea.id)
    const ends = new Set(links.map(([, , endsOn]) => endsOn))
    assert.lengthOf([...ends], 1)
  })

  test('do not give back pupils to a borrower who teaches them', async ({ client, assert }) => {
    const { lea, martin, manager, leave, pupilOfMartin } = await setup(client)
    await leave([lea.id, pupilOfMartin.id])
    await lendRights(manager.id, martin.id, 'pupil.enrol')
    const borrower = await signInAs(client, martin.id)
    const body = { pupilIds: [pupilOfMartin.id] }
    assert.equal(await codeOf(borrower, 'POST', '/api/departures/cancel', body), 'E_LASTING_GAIN')
  })
})

test.group('Departures | family', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('keep their access until the end of the school year', async ({ client, assert }) => {
    const { lea, marc, paul, leave } = await setup(client)
    await leave([lea.id])
    for (const reader of [lea.id, marc.id]) {
      assert.isTrue(await isShown(reader, lea.id, '2026-10-01'))
      assert.isTrue(await isShown(reader, lea.id, END))
      assert.isFalse(await isShown(reader, lea.id, '2027-09-01'))
    }
    const { id: groupId } = await addNextClass()
    await new EnrolmentService().enrol({ pupilId: paul.id, groupId, from: NEXT.startsOn })
    assert.isTrue(await isShown(marc.id, paul.id, '2027-09-12'))
    assert.isFalse(await isShown(marc.id, lea.id, '2027-09-12'))
  })

  test('keep their access in the summer when a class waits for the pupil', async ({
    client,
    assert,
  }) => {
    const { lea, marc } = await setup(client)
    const { id: groupId } = await addNextClass()
    await new EnrolmentService().enrol({ pupilId: lea.id, groupId, from: NEXT.startsOn })
    for (const reader of [lea.id, marc.id]) {
      assert.isTrue(await isShown(reader, lea.id, '2027-09-05'))
    }
    const newcomer = await createPerson('Zoé', 'Nouvelle')
    await new EnrolmentService().enrol({ pupilId: newcomer.id, groupId, from: NEXT.startsOn })
    assert.isFalse(await isShown(newcomer.id, newcomer.id, '2027-09-05'))
  })

  test('give nothing to a guardian without access', async ({ client, assert }) => {
    const { lea, marc, leave } = await setup(client)
    await Guardianship.query().where({ guardianId: marc.id }).update({ access: 'none' })
    await leave([lea.id])
    assert.isFalse(await isShown(marc.id, lea.id, '2026-10-01'))
  })

  test('tell the last day to those who manage the classes only', async ({ client, assert }) => {
    const { lea, marc, leave } = await setup(client)
    await leave([lea.id])
    for (const { id } of [lea, marc]) {
      const browser = await signInAs(client, id)
      const file = await dataOf(browser, 'GET', `/api/pupils/${lea.id}`)
      assert.isNull(file.departure)
      assert.isEmpty(file.groups)
      const body = { pupilIds: [lea.id] }
      assert.equal(await codeOf(browser, 'POST', '/api/departures/cancel', body), 'E_RIGHT_MISSING')
    }
  })
})
