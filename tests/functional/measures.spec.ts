import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import AbsenceStatement from '#models/absence_statement'
import Booking from '#models/booking'
import DataAccess from '#models/data_access'
import Measure from '#models/measure'
import SchoolYear from '#models/school_year'
import StaffRole from '#models/staff_role'
import TeacherAbsence from '#models/teacher_absence'
import type { TestBrowser } from '#tests/helpers/browser'
import { createRoom, MONDAY } from '#tests/helpers/days'
import { signInStaff } from '#tests/helpers/family'
import { openRecords, REASON } from '#tests/helpers/pupil_records'
import { codeOf, dataOf, pick } from '#tests/helpers/requests'
import { at, separateLevels } from '#tests/helpers/roll_calls'
import { onSchoolDay } from '#tests/helpers/school_day'
import { renewSession } from '#tests/helpers/signed_in'

const WEDNESDAY = '2026-10-07'
const DETENTION = { type: 'detention', startsOn: WEDNESDAY, startMinute: 1020, endMinute: 1080 }
const EXCLUSION = { type: 'school_exclusion', startsOn: '2026-10-06', endsOn: WEDNESDAY }

test.group('Punishments', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('reach the family at the hour of the school, and not before', async ({ client, assert }) => {
    const day = await openRecords(client)
    const { punish, measuresSeenBy, mother, pupil, anna, nina } = day
    assert.isNull(await punish())
    assert.isEmpty(await measuresSeenBy(mother))
    at('18:05')
    await renewSession(client, mother, anna.id)
    const [seen] = await measuresSeenBy(mother)
    assert.deepInclude(seen, { type: 'work', reason: REASON, isSigned: false, state: 'given' })
    assert.notProperty(seen, 'incidentId')
    assert.notProperty(seen, 'signatures')
    await renewSession(client, pupil, nina.id)
    assert.lengthOf(await measuresSeenBy(pupil), 1)
    const lines = await DataAccess.query().where({ action: 'record.write', isChange: true })
    assert.deepEqual(
      lines.map(({ targetId }) => targetId),
      [nina.id]
    )
  })

  test('are corrected by their author until the family reads them', async ({ client, assert }) => {
    const { punish, act, teacher, schoolLife, martin, school } = await openRecords(client)
    await punish()
    const change = { type: 'apology', reason: 'Une insolence' }
    assert.isNull(await act('', change, teacher, 'PUT'))
    at('18:05')
    await renewSession(client, teacher, martin.id)
    await renewSession(client, schoolLife, school.person.id)
    assert.equal(await act('', change, teacher, 'PUT'), 'E_ALREADY_SHOWN')
    assert.equal(await act('/cancellation', {}, teacher), 'E_ALREADY_SHOWN')
    assert.isNull(await act('', { ...change, reason: 'Un retard' }, schoolLife, 'PUT'))
  })

  test('are only given to pupils that a teacher has, and corrected by nobody else', async ({
    client,
    assert,
  }) => {
    const day = await openRecords(client)
    const { punish, act, classmateOfPaul, mother, pupil, watcher } = day
    assert.equal(await punish({ pupilId: classmateOfPaul.id }), 'E_PUPIL_NOT_FOUND')
    for (const browser of [mother, pupil])
      assert.equal(await punish({}, browser), 'E_RIGHT_MISSING')
    assert.isNull(await punish())
    assert.equal(
      await act('', { type: 'work', reason: 'Autre' }, watcher.browser, 'PUT'),
      'E_MEASURE_NOT_FOUND'
    )
    assert.equal(await act('/cancellation', {}, watcher.browser), 'E_MEASURE_NOT_FOUND')
  })

  test('are held back or shown at once by the school life only', async ({ client, assert }) => {
    const { punish, act, teacher, schoolLife, measuresSeenBy, mother } = await openRecords(client)
    assert.equal(await punish({ publication: 'now' }), 'E_PUPIL_NOT_FOUND')
    assert.isNull(await punish({ publication: 'held' }, schoolLife))
    const { measures } = await dataOf(schoolLife, 'GET', '/api/measures?view=held')
    assert.lengthOf(measures, 1)
    const show = { publication: 'now' }
    assert.equal(await act('/publication', show, teacher, 'PUT'), 'E_RIGHT_MISSING')
    assert.isEmpty(await measuresSeenBy(mother))
    assert.isNull(await act('/publication', show, schoolLife, 'PUT'))
    assert.lengthOf(await measuresSeenBy(mother), 1)
    assert.equal(
      await act('/publication', { publication: 'held' }, schoolLife, 'PUT'),
      'E_ALREADY_SHOWN'
    )
  })

  test('stay readable without their reason once cancelled', async ({ client, assert }) => {
    const { punish, act, schoolLife, measuresSeenBy, mother } = await openRecords(client)
    await punish()
    assert.isNull(await act('/cancellation'))
    assert.lengthOf(await Measure.all(), 0)
    await punish({ publication: 'now', task: 'Exercice 4' }, schoolLife)
    assert.isNull(await act('/cancellation'))
    const [seen] = await measuresSeenBy(mother)
    assert.deepInclude(seen, { state: 'cancelled', reason: null, task: null })
    assert.equal(await act('/cancellation'), 'E_MEASURE_STATE')
  })

  test('of the family of somebody are given by a colleague', async ({ client, assert }) => {
    const day = await openRecords(client)
    const { martin, paul, punish, teacher } = day
    await StaffRole.create({ personId: martin.id, role: 'school_life', startsOn: '2026-09-01' })
    await renewSession(client, teacher, martin.id)
    assert.equal(await punish({ pupilId: paul.id }), 'E_OWN_FAMILY')
    assert.isNull(await punish({ pupilId: day.nina.id }))
    assert.isNull(await punish({ pupilId: day.lea.id }))
    const { measures } = await dataOf(teacher, 'GET', '/api/measures?view=all')
    assert.deepEqual(
      measures.map(({ pupil }: any) => pupil.id),
      [day.nina.id]
    )
  })
})

test.group('Detentions', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('need a pupil who is free', async ({ client, assert }) => {
    const { punish, maths, act, schoolLife } = await openRecords(client)
    const { heldOn, startMinute, endMinute } = maths
    const during = { type: 'detention', startsOn: heldOn, startMinute, endMinute }
    assert.equal(await punish(during), 'E_PUPIL_BUSY')
    assert.isNull(await punish(DETENTION))
    assert.equal(await punish(DETENTION), 'E_PUPIL_BUSY')
    const same = { ...DETENTION, reason: 'Un autre motif' }
    assert.isNull(await act('', same, schoolLife, 'PUT'))
  })

  test('need a room that nobody keeps for something else', async ({ client, assert }) => {
    const { punish, act, school, schoolLife, martin } = await openRecords(client)
    const room = await createRoom('B204')
    const keep = (values: object = {}) =>
      Booking.create({
        ...{ roomId: room.id, kind: 'booking', state: 'accepted', title: 'Conseil' },
        ...{ askedBy: martin.id, decidedBy: school.person.id, decidedAt: DateTime.now() },
        ...{ startsOn: WEDNESDAY, startMinute: 1050 },
        ...{ endsOn: WEDNESDAY, endMinute: 1140, ...values },
      })
    const detention = { ...DETENTION, roomId: room.id }
    const booking = await keep()
    assert.equal(await punish(detention, schoolLife), 'E_DETENTION_ROOM')
    await booking.merge({ state: 'asked', decidedBy: null, decidedAt: null }).save()
    assert.isNull(await punish(detention, schoolLife))
    assert.isNull(await act('/cancellation'))
    const decision = { decidedBy: school.person.id, decidedAt: DateTime.now() }
    await booking.merge({ state: 'accepted', askedBy: school.person.id, ...decision }).save()
    assert.isNull(await punish(detention, schoolLife), 'the room was kept for this')
    assert.isNull(await act('/cancellation'))
    await keep({ kind: 'closure', askedBy: school.person.id, startsOn: MONDAY })
    assert.equal(await punish(detention, schoolLife), 'E_DETENTION_ROOM')
  })

  test('need somebody who is free to watch over them', async ({ client, assert }) => {
    const { punish, act, maths, martin, schoolLife, lastMeasure } = await openRecords(client)
    const { heldOn: startsOn, startMinute, endMinute } = maths
    await maths.related('groups').detach()
    const during = { type: 'detention', startsOn, startMinute, endMinute, supervisorId: martin.id }
    const moved = { ...during, reason: REASON }
    assert.equal(await punish(during, schoolLife), 'E_SUPERVISOR_BUSY')
    assert.isNull(await punish({ ...during, ...DETENTION }, schoolLife))
    assert.equal(await act('', moved, schoolLife, 'PUT'), 'E_SUPERVISOR_BUSY')
    await maths.merge({ isCancelled: true }).save()
    assert.isNull(await act('', moved, schoolLife, 'PUT'))
    const settled = await lastMeasure()
    assert.equal(settled.startMinute, startMinute)
    await TeacherAbsence.create({
      ...{ teacherId: martin.id, declaredBy: martin.id, kind: 'duty', title: 'Jury' },
      ...{ startsOn: WEDNESDAY, startMinute: 960, endsOn: WEDNESDAY, endMinute: 1030 },
    })
    assert.equal(await act('', { ...moved, ...DETENTION }, schoolLife, 'PUT'), 'E_SUPERVISOR_BUSY')
  })

  test('are on the timetable of the family once it can read them', async ({ client, assert }) => {
    const day = await openRecords(client)
    const { punish, act, mother, teacher, pupil, schoolLife, nina, anna } = day
    const shownTo = (browser: TestBrowser, from = MONDAY, to = '2026-10-11') =>
      pick(
        dataOf(browser, 'GET', `/api/pupils/${nina.id}/schedule?from=${from}&to=${to}`),
        ({ detentions }) => detentions
      )
    assert.isNull(await punish({ ...DETENTION, task: 'Exercice 4' }))
    assert.isEmpty(await shownTo(mother))
    at('18:05')
    await renewSession(client, mother, anna.id)
    await renewSession(client, pupil, nina.id)
    await renewSession(client, teacher, day.martin.id)
    await renewSession(client, schoolLife, day.school.person.id)
    for (const browser of [mother, pupil]) {
      const [seen, ...others] = await shownTo(browser)
      assert.isEmpty(others)
      assert.deepInclude(seen, { date: WEDNESDAY, startMinute: 1020, endMinute: 1080 })
      assert.deepInclude(seen, { task: 'Exercice 4', room: null })
      assert.notInclude(JSON.stringify(seen), REASON)
    }
    assert.isEmpty(await shownTo(mother, '2026-10-12', '2026-10-18'))
    assert.isEmpty(await shownTo(teacher), 'a teacher reads the timetable, not the detentions')
    assert.isNull(await act('/cancellation'))
    assert.isEmpty(await shownTo(mother))
  })

  test('are watched without knowing why', async ({ client, assert }) => {
    const { punish, watcher, act, teacher, mother } = await openRecords(client)
    await punish({ ...DETENTION, task: 'Exercice 4' })
    const url = `/api/detentions/${WEDNESDAY}`
    const { detentions } = await dataOf(watcher.browser, 'GET', url)
    assert.lengthOf(detentions, 1)
    assert.deepInclude(detentions[0], { task: 'Exercice 4', state: 'given', startMinute: 1020 })
    assert.notInclude(JSON.stringify(detentions), REASON)
    for (const browser of [teacher, mother])
      assert.equal(await codeOf(browser, 'GET', url), 'E_RIGHT_MISSING')
    assert.isNull(await act('/outcome', { outcome: 'missed' }, watcher.browser, 'PUT'))
    assert.isNull(await act('/outcome', { outcome: 'done' }, teacher, 'PUT'))
    assert.equal(await pick(Measure.firstOrFail(), ({ state }) => state), 'done')
  })

  test('are watched by somebody who works at the school', async ({ client, assert }) => {
    const { punish, nina, martin, teacher } = await openRecords(client)
    assert.equal(await punish({ ...DETENTION, supervisorId: nina.id }), 'E_MEASURE_INVALID')
    assert.isNull(await punish({ ...DETENTION, supervisorId: martin.id }))
    const { detentions } = await dataOf(teacher, 'GET', '/api/records/mine')
    assert.lengthOf(detentions, 1)
  })

  test('leave other outcomes to those who gave them', async ({ client, assert }) => {
    const { punish, act, watcher, teacher } = await openRecords(client)
    await punish()
    const done = { outcome: 'done' }
    assert.equal(await act('/outcome', done, watcher.browser, 'PUT'), 'E_MEASURE_NOT_FOUND')
    assert.isNull(await act('/outcome', done, teacher, 'PUT'))
    await Measure.query().delete()
    await punish({ type: 'lesson_exclusion' })
    assert.equal(await act('/outcome', done, teacher, 'PUT'), 'E_MEASURE_STATE')
  })
})

test.group('Sanctions', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('are prepared by the school life and decided by the management', async ({
    client,
    assert,
  }) => {
    const day = await openRecords(client)
    const { prepare, pronounce, schoolLife, teacher, mother, measuresSeenBy, act } = day
    assert.equal(await prepare({}, teacher), 'E_RIGHT_MISSING')
    assert.isNull(await prepare())
    assert.isEmpty(await measuresSeenBy(mother))
    assert.equal(await pronounce({}, schoolLife), 'E_RIGHT_MISSING')
    assert.equal(
      await act('/publication', { publication: 'now' }, schoolLife, 'PUT'),
      'E_MEASURE_STATE'
    )
    assert.isNull(await pronounce())
    assert.equal(await pronounce(), 'E_MEASURE_STATE')
    const [seen] = await measuresSeenBy(mother)
    assert.deepInclude(seen, { type: 'warning', decidedBy: 'head', givenOn: MONDAY })
    const change = { type: 'warning', reason: 'Autre', heardOn: MONDAY, decidedBy: 'head' }
    assert.equal(await act('', change, schoolLife, 'PUT'), 'E_MEASURE_NOT_FOUND')
    assert.equal(await act('/cancellation', {}, schoolLife), 'E_MEASURE_NOT_FOUND')
  })

  test('need a hearing first, and the board to expel', async ({ client, assert }) => {
    const { prepare, pronounce } = await openRecords(client)
    const cases: [object, object, string | null][] = [
      [{ heardOn: null }, {}, 'E_MEASURE_INVALID'],
      [{ heardOn: '2026-10-06' }, {}, 'E_MEASURE_INVALID'],
      [{ type: 'expulsion' }, {}, 'E_MEASURE_INVALID'],
      [{ type: 'expulsion' }, { decidedBy: 'board' }, null],
      [{ type: 'community_service' }, {}, 'E_MEASURE_INVALID'],
      [{ type: 'community_service', hours: 10 }, {}, null],
      [{ type: 'school_exclusion' }, {}, 'E_MEASURE_INVALID'],
      [{ type: 'school_exclusion', suspendedUntil: '2027-10-05' }, {}, null],
      [{ type: 'access_ban', heardOn: null }, {}, 'E_MEASURE_INVALID'],
    ]
    for (const [given, decision, code] of cases) {
      await Measure.query().delete()
      assert.isNull(await prepare(given))
      assert.equal(await pronounce(decision), code, JSON.stringify(given))
    }
  })

  test('never take a punishment for a sanction', async ({ client, assert }) => {
    const { punish, prepare, act, schoolLife } = await openRecords(client)
    assert.isNotNull(await punish({ type: 'warning' }))
    assert.isNotNull(await prepare({ type: 'work' }))
    await punish()
    const change = { type: 'warning', reason: REASON, heardOn: MONDAY }
    assert.equal(await act('', change, schoolLife, 'PUT'), 'E_MEASURE_INVALID')
  })

  test('that exclude a pupil announce that they are away', async ({ client, assert }) => {
    const { prepare, pronounce, act, manager, nina, childOf, mother } = await openRecords(client)
    const announced = () => AbsenceStatement.query().where('pupilId', nina.id)
    await prepare(EXCLUSION)
    assert.lengthOf(await announced(), 0)
    assert.isNull(await pronounce())
    const [row] = await announced()
    assert.deepInclude(row.$attributes, { startsOn: '2026-10-06', endsOn: WEDNESDAY })
    assert.isTrue(row.isFromSchool)
    const longer = {
      ...{ ...EXCLUSION, endsOn: '2026-10-08', reason: REASON },
      ...{ heardOn: MONDAY, decidedBy: 'head' },
    }
    assert.isNull(await act('', longer, manager, 'PUT'))
    const [changed, ...others] = await announced()
    assert.isEmpty(others)
    assert.equal(changed.endsOn, '2026-10-08')
    assert.exists(await childOf(mother))
    assert.isNull(await act('/cancellation', {}, manager))
    assert.lengthOf(await announced(), 0)
  })

  test('wait for another offence, and are then carried out', async ({ client, assert }) => {
    const { prepare, pronounce, act, manager, schoolLife, nina } = await openRecords(client)
    const announced = () => AbsenceStatement.query().where('pupilId', nina.id)
    await prepare({ type: 'school_exclusion', suspendedUntil: '2027-10-05' })
    await pronounce()
    assert.lengthOf(await announced(), 0)
    const { startsOn, endsOn } = EXCLUSION
    assert.equal(await act('/lifting', { startsOn, endsOn }, schoolLife), 'E_RIGHT_MISSING')
    assert.equal(await act('/lifting', {}, manager), 'E_MEASURE_INVALID')
    assert.isNull(await act('/lifting', { startsOn, endsOn }, manager))
    assert.lengthOf(await announced(), 1)
    assert.equal(await act('/lifting', { startsOn, endsOn }, manager), 'E_MEASURE_STATE')
  })

  test('stay in the file as long as the law says', async ({ client, assert }) => {
    const { prepare, pronounce, lastMeasure } = await openRecords(client)
    const year = await SchoolYear.firstOrFail()
    const end = Number(year.endsOn.slice(0, 4))
    const erasedIn: [object, number | null][] = [
      [{ type: 'warning' }, end],
      [{ type: 'reprimand' }, end + 1],
      [EXCLUSION, end + 2],
      [{ type: 'expulsion' }, null],
    ]
    for (const [given, expected] of erasedIn) {
      await prepare(given)
      assert.isNull(await pronounce({ decidedBy: 'board' }))
      const { erasedOn } = await lastMeasure()
      assert.equal(erasedOn && Number(erasedOn.slice(0, 4)), expected)
      await Measure.query().delete()
    }
  })

  test('are kept to the levels of the school life', async ({ client, assert }) => {
    const day = await openRecords(client)
    const { prepare, classmateOfPaul } = day
    const { second } = await separateLevels(day as any)
    const { browser } = await signInStaff(client, 'school_life', [second.id])
    assert.isNull(await prepare({}, browser))
    assert.equal(await prepare({ pupilId: classmateOfPaul.id }, browser), 'E_PUPIL_NOT_FOUND')
    await prepare({ pupilId: classmateOfPaul.id })
    const { measures } = await dataOf(browser, 'GET', '/api/measures?view=prepared')
    assert.lengthOf(measures, 1)
  })
})
