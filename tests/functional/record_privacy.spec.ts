import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import testUtils from '@adonisjs/core/services/test_utils'
import HeadTeacher from '#models/head_teacher'
import Measure from '#models/measure'
import SchoolYear from '#models/school_year'
import StaffRole from '#models/staff_role'
import { purgeRecords } from '#services/pupil_record/record_purge'
import { signInStaff } from '#tests/helpers/family'
import { openRecords } from '#tests/helpers/pupil_records'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { at, separateLevels } from '#tests/helpers/roll_calls'
import { onSchoolDay } from '#tests/helpers/school_day'
import { renewSession, signInAs } from '#tests/helpers/signed_in'

const EXCLUSION = { type: 'school_exclusion', startsOn: '2026-10-06', endsOn: '2026-10-07' }
const idOf = (response: { body(): any }) => response.body().data.id as string
const textOf = (content: unknown) => JSON.stringify(content)

test.group('Pupil record | what a family could guess', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('is not told by the absences while a decision is held back', async ({ client, assert }) => {
    const { prepare, pronounce, act, manager, childOf, mother, pupil } = await openRecords(client)
    await prepare(EXCLUSION)
    assert.isNull(await pronounce({ publication: 'held' }))
    for (const browser of [mother, pupil]) {
      const { announced } = await childOf(browser)
      assert.isEmpty(announced)
    }
    assert.isNull(await act('/publication', { publication: 'now' }, manager, 'PUT'))
    const { announced } = await childOf(mother)
    assert.lengthOf(announced, 1)
  })

  test('is only shown sooner by the management', async ({ client, assert }) => {
    const { prepare, pronounce, act, schoolLife, manager } = await openRecords(client)
    await prepare()
    await pronounce({ publication: 'held' })
    const show = { publication: 'now' }
    assert.equal(await act('/publication', show, schoolLife, 'PUT'), 'E_MEASURE_NOT_FOUND')
    assert.isNull(await act('/publication', show, manager, 'PUT'))
  })
})

test.group('Pupil record | an incident with a child of the staff', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('is not reached through the other pupil', async ({ client, assert }) => {
    const day = await openRecords(client)
    const { martin, lea, nina, report, schoolLife, punish, prepare, act, lastMeasure } = day
    const people: [string, string][] = [
      [nina.id, 'author'],
      [lea.id, 'victim'],
    ]
    const incidentId = idOf(await report(people, {}, schoolLife))
    await prepare({ incidentId })
    const { version } = await lastMeasure()
    await StaffRole.create({ personId: martin.id, role: 'management', startsOn: '2026-09-01' })
    const mother = await signInAs(client, martin.id)
    const { incidents } = await dataOf(mother, 'GET', `/api/pupils/${nina.id}/record`)
    assert.isEmpty(incidents)
    assert.equal(await punish({ incidentId }, mother), 'E_OWN_FAMILY')
    assert.equal(await prepare({ incidentId }, mother), 'E_OWN_FAMILY')
    const decided = { version, decidedBy: 'head', publication: 'now' }
    assert.equal(await act('/pronouncement', decided, mother), 'E_OWN_FAMILY')
    assert.equal(await act('/cancellation', {}, mother), 'E_OWN_FAMILY')
  })

  test('does not come back to its author with those added later', async ({ client, assert }) => {
    const day = await openRecords(client)
    const { nina, lea, classmateOfPaul, report, schoolLife, teacher } = day
    const id = idOf(await report([[nina.id, 'author']]))
    const mine = async () => {
      const { incidents } = await dataOf(teacher, 'GET', '/api/records/mine')
      return incidents
    }
    const change = (version: number, ...added: string[]) =>
      codeOf(schoolLife, 'PUT', `/api/incidents/${id}`, {
        version,
        people: [nina.id, ...added].map((pupilId) => ({ pupilId, part: 'author' })),
      })
    assert.isNull(await change(1, classmateOfPaul.id))
    const [seen] = await mine()
    assert.deepEqual(
      seen.people.map((one: any) => one.id),
      [nina.id]
    )
    assert.isNull(await change(2, classmateOfPaul.id, lea.id))
    assert.isEmpty(await mine())
  })

  test('is not read by a parent who watches, or heads the class', async ({ client, assert }) => {
    const { martin, lea, punish, schoolLife, teacher, classB } = await openRecords(client)
    const link = { teacherId: martin.id, groupId: classB.id, startsOn: '2026-09-01' }
    await HeadTeacher.create(link)
    const detention = {
      ...{ type: 'detention', startsOn: '2026-10-07', startMinute: 1020, endMinute: 1080 },
      ...{ pupilId: lea.id, supervisorId: martin.id, publication: 'held' },
    }
    assert.isNull(await punish(detention, schoolLife))
    assert.isNull(await punish({ pupilId: lea.id, publication: 'now' }, schoolLife))
    const { detentions } = await dataOf(teacher, 'GET', '/api/records/mine')
    assert.isEmpty(detentions)
    const { measures } = await dataOf(teacher, 'GET', '/api/records/classes')
    assert.isEmpty(measures)
  })

  test('keeps a pupil who has a measure from it', async ({ client, assert }) => {
    const { nina, lea, report, schoolLife, punish } = await openRecords(client)
    const people: [string, string][] = [
      [nina.id, 'author'],
      [lea.id, 'victim'],
    ]
    const id = idOf(await report(people, {}, schoolLife))
    await punish({ incidentId: id }, schoolLife)
    const change = (pupilId: string) =>
      codeOf(schoolLife, 'PUT', `/api/incidents/${id}`, {
        version: 1,
        people: [{ pupilId, part: 'author' }],
      })
    assert.equal(await change(lea.id), 'E_PERSON_HAS_MEASURE')
    assert.isNull(await change(nina.id))
  })

  test('shows a member of the school life the measures of their levels', async ({
    client,
    assert,
  }) => {
    const day = await openRecords(client)
    const { nina, paul, report, schoolLife, punish } = day
    const { second } = await separateLevels(day as any)
    const people: [string, string][] = [
      [nina.id, 'author'],
      [paul.id, 'author'],
    ]
    const incidentId = idOf(await report(people, {}, schoolLife))
    await punish({ incidentId }, schoolLife)
    await punish({ incidentId, pupilId: paul.id }, schoolLife)
    const { browser } = await signInStaff(client, 'school_life', [second.id])
    const { measures } = await dataOf(browser, 'GET', `/api/incidents/${incidentId}`)
    assert.deepEqual(
      measures.map((one: any) => one.pupil.id),
      [nina.id]
    )
  })
})

test.group('Pupil record | the log', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('does not tell the administrator whose record was opened', async ({ client, assert }) => {
    const { nina, prepare, manager } = await openRecords(client)
    await prepare()
    const { browser } = await signInStaff(client, 'admin')
    const url = '/api/logs/accesses'
    const { accesses } = await dataOf(browser, 'GET', `${url}?action=record.handle`)
    assert.isNotEmpty(accesses)
    assert.notInclude(textOf(accesses), nina.id)
    const about = await dataOf(browser, 'GET', `${url}?personId=${nina.id}&action=record.handle`)
    assert.isEmpty(about.accesses)
    const known = await dataOf(manager, 'GET', `${url}?action=record.handle`)
    assert.include(textOf(known), nina.id)
  })

  test('does not tell a manager what is noted of their own child', async ({ client, assert }) => {
    const { nina, bruno, prepare } = await openRecords(client)
    await prepare()
    await StaffRole.create({ personId: bruno.id, role: 'management', startsOn: '2026-09-01' })
    const father = await signInAs(client, bruno.id)
    const url = `/api/logs/accesses?personId=${nina.id}`
    assert.notInclude(textOf(await dataOf(father, 'GET', url)), 'record.handle')
  })
})

test.group('Pupil record | how long it stays', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('lets a family read what is given on the last evening', async ({ client, assert }) => {
    const { schoolLife, punish, school } = await openRecords(client)
    await SchoolYear.query().update({ endsOn: '2027-07-03' })
    at('18:30', '2027-07-02')
    await renewSession(client, schoolLife, school.person.id)
    assert.isNull(await punish({}, schoolLife))
    const { erasedOn } = await Measure.firstOrFail()
    assert.equal(erasedOn, '2027-08-31')
  })

  test('ends for a sanction that nobody has decided', async ({ client, assert }) => {
    const { nina, report, prepare, schoolLife } = await openRecords(client)
    const incidentId = idOf(await report([[nina.id, 'author']], {}, schoolLife))
    await prepare({ incidentId })
    const erased = await purgeRecords(DateTime.fromISO('2028-09-02T04:40:00Z'))
    assert.deepInclude(erased, { measures: 1, incidents: 1 })
  })
})

test.group('Pupil record | corrections', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('leave a suspended measure alone, and its days when it is lifted', async ({
    client,
    assert,
  }) => {
    const { prepare, pronounce, act, schoolLife, manager, lastMeasure } = await openRecords(client)
    const service = { type: 'community_service', hours: 10, task: 'Aider au CDI' }
    await prepare({ ...service, suspendedUntil: '2027-10-05' })
    await pronounce()
    const done = { outcome: 'done' }
    assert.equal(await act('/outcome', done, schoolLife, 'PUT'), 'E_MEASURE_STATE')
    assert.isNull(await act('/lifting', {}, manager))
    assert.isNull(await act('/outcome', done, schoolLife, 'PUT'))
    const { state } = await lastMeasure()
    assert.equal(state, 'done')
  })
})
