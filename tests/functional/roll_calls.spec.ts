import { randomUUID } from 'node:crypto'
import { setTimeout } from 'node:timers/promises'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import Attendance from '#models/attendance'
import AttendanceChange from '#models/attendance_change'
import Enrolment from '#models/enrolment'
import RollCall from '#models/roll_call'
import { lockOpenYear } from '#services/school_calendar'
import { addGroup, MONDAY } from '#tests/helpers/days'
import { createPerson } from '#tests/helpers/people'
import { codeOf, dataOf } from '#tests/helpers/requests'
import {
  at,
  entry,
  finish,
  openRollCall,
  refusalOf,
  sending,
  type RollCallDay,
} from '#tests/helpers/roll_calls'
import { onSchoolDay } from '#tests/helpers/school_day'
import { renewSession, signInAs } from '#tests/helpers/signed_in'

const TUESDAY = '2026-10-06'

const everybody = ({ lea, pupilOfMartin }: RollCallDay) => [entry(lea.id), entry(pupilOfMartin.id)]

const noteOne = (pupilId: string, values: object) => ({
  ...sending([]),
  pupils: undefined,
  ...entry(pupilId, 'present', values),
  pupilId: undefined,
})

test.group('Roll calls', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('show the pupils of the lesson, and nobody is present before the end', async ({
    client,
    assert,
  }) => {
    const day = await openRollCall(client)
    const { lesson, rollCall, pupils, canWrite } = await day.read()
    assert.equal(lesson.id, day.maths.id)
    assert.deepEqual(rollCall, null)
    assert.isTrue(canWrite)
    assert.deepEqual(
      pupils.map((one: any) => [one.firstName, one.attendance]),
      [
        ['Léa', null],
        ['Nina', null],
      ]
    )
    assert.notProperty(pupils[0], 'birthDate')
  })

  test('write everybody once finished', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const pupils = [entry(day.lea.id, 'late'), entry(day.pupilOfMartin.id, 'absent')]
    const answer = await finish(day.teacher, day.maths.id, sending(pupils))
    assert.deepEqual(answer.kept, [])
    assert.deepEqual(answer.ignored, [])

    const { rollCall, pupils: read } = await day.read()
    assert.isTrue(rollCall.isFinished)
    assert.equal(rollCall.finishedBy.lastName, 'Martin')
    assert.deepEqual(
      read.map(({ attendance }: any) => [
        attendance.state,
        attendance.lateMinutes,
        attendance.version,
      ]),
      [
        ['late', 10, 1],
        ['absent', null, 1],
      ]
    )
    assert.lengthOf(await AttendanceChange.all(), 0)
  })

  test('leave a pupil who came after the list to be checked', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const late = await createPerson('Tom', 'Olivier')
    await Enrolment.create({
      pupilId: late.id,
      groupId: day.classB.id,
      kind: 'class',
      startsOn: MONDAY,
    })
    await finish(day.teacher, day.maths.id, sending(everybody(day)))
    assert.deepEqual(await day.statesOf(), { Léa: 'present', Tom: null, Nina: 'present' })
  })

  test('ignore somebody who is not in the lesson', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const stranger = entry(day.classmateOfPaul.id, 'absent')
    const { ignored } = await finish(
      day.teacher,
      day.maths.id,
      sending([...everybody(day), stranger])
    )
    assert.deepEqual(ignored, [day.classmateOfPaul.id])
    assert.lengthOf(await Attendance.query().where('pupilId', day.classmateOfPaul.id), 0)
  })

  test('create nothing more when they are sent twice', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const body = sending([entry(day.lea.id, 'absent'), entry(day.pupilOfMartin.id)])
    await finish(day.teacher, day.maths.id, body)
    const noted = noteOne(day.lea.id, { state: 'late', lateMinutes: 20, seen: 1 })
    const url = `/api/occurrences/${day.maths.id}/roll-call/pupils/${day.lea.id}`
    await dataOf(day.school.browser, 'PUT', url, noted)

    const again = await finish(day.teacher, day.maths.id, body)
    assert.deepEqual(again.kept, [])
    assert.deepEqual(await day.statesOf(), { Léa: 'late', Nina: 'present' })
    assert.lengthOf(await RollCall.all(), 1)
    assert.lengthOf(await AttendanceChange.all(), 1)
  })

  test('refuse the identifier of a sending about another lesson or person', async ({
    client,
    assert,
  }) => {
    const day = await openRollCall(client)
    const body = sending(everybody(day))
    await finish(day.teacher, day.maths.id, body)
    const sport = await day.lessonOf(day.courses.sport.id)
    assert.equal(await refusalOf(day.school.browser, sport.id, body), 'E_SENDING_KNOWN')
    assert.equal(await refusalOf(day.school.browser, day.maths.id, body), 'E_SENDING_KNOWN')
  })

  test('keep what somebody else has noted in the meantime, and remember both', async ({
    client,
    assert,
  }) => {
    const day = await openRollCall(client)
    const url = `/api/occurrences/${day.maths.id}/roll-call/pupils/${day.lea.id}`
    const noted = noteOne(day.lea.id, { state: 'late', lateMinutes: 7 })
    await dataOf(day.school.browser, 'PUT', url, noted)
    const before = await day.read()
    assert.isFalse(before.rollCall.isFinished)
    assert.deepInclude(before.pupils[0].attendance, { state: 'late', isFromSchool: true })

    const pupils = [entry(day.lea.id, 'absent'), entry(day.pupilOfMartin.id)]
    const { kept } = await finish(day.teacher, day.maths.id, sending(pupils))
    assert.deepEqual(kept, [day.lea.id])
    assert.deepEqual(await day.statesOf(), { Léa: 'late', Nina: 'present' })

    const { changes } = await dataOf(
      day.school.browser,
      'GET',
      `/api/occurrences/${day.maths.id}/roll-call/changes`
    )
    assert.deepEqual(
      changes.map((one: any) => [
        one.author.lastName,
        one.before?.state ?? null,
        one.after.state,
        one.isApplied,
      ]),
      [
        ['schoollife', null, 'late', true],
        ['Martin', 'late', 'absent', false],
      ]
    )
  })

  test('are corrected by the teacher until the end of the day', async ({ client, assert }) => {
    const day = await openRollCall(client)
    await finish(day.teacher, day.maths.id, sending(everybody(day)))
    at('17:30')
    const correction = [entry(day.lea.id, 'absent', { seen: 1 })]
    await finish(day.teacher, day.maths.id, sending(correction))
    assert.deepEqual(await day.statesOf(), { Léa: 'absent', Nina: 'present' })
    const [change] = await AttendanceChange.all()
    assert.equal(change.authorId, day.martin.id)
    assert.deepInclude(change.before, { state: 'present' })
    assert.deepInclude(change.after, { state: 'absent' })

    at('08:00', TUESDAY)
    await renewSession(client, day.teacher, day.martin.id)
    const again = [entry(day.lea.id, 'present', { seen: 2 })]
    assert.equal(await refusalOf(day.teacher, day.maths.id, sending(again)), 'E_ROLL_CALL_FINISHED')
    await renewSession(client, day.school.browser, day.school.person.id)
    await finish(day.school.browser, day.maths.id, sending(again))
    assert.deepEqual(await day.statesOf(day.school.browser), { Léa: 'present', Nina: 'present' })
  })

  test('begin with the lesson, not before', async ({ client, assert }) => {
    const day = await openRollCall(client, '07:59')
    const body = sending(everybody(day))
    const { canWrite } = await day.read()
    assert.isFalse(canWrite)
    assert.equal(await refusalOf(day.teacher, day.maths.id, body), 'E_LESSON_NOT_BEGUN')
    at('08:00')
    await finish(day.teacher, day.maths.id, body)
  })

  test('refuse a cancelled lesson', async ({ client, assert }) => {
    const day = await openRollCall(client, '07:30')
    assert.isNull(await day.act('PUT', day.maths, 'cancellation'))
    at('08:10')
    const body = sending(everybody(day))
    assert.equal(await refusalOf(day.teacher, day.maths.id, body), 'E_LESSON_CANCELLED')
    const { canWrite } = await day.read()
    assert.isFalse(canWrite)
  })

  test('note an exit and a return within the lesson', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const exit = { to: 'infirmary', minute: 500, returnMinute: null as number | null }
    const refuse = (values: object) =>
      refusalOf(day.teacher, day.maths.id, sending([entry(day.lea.id, 'present', values)]))
    const sent = 'E_ATTENDANCE_INVALID'
    assert.equal(await refuse({ exit: { ...exit, minute: 479 } }), sent)
    assert.equal(await refuse({ exit: { ...exit, minute: 536 } }), sent)
    assert.equal(await refuse({ exit: { ...exit, returnMinute: 499 } }), sent)
    assert.equal(await refuse({ state: 'absent', exit }), sent)
    assert.equal(await refuse({ lateMinutes: 4 }), sent)
    assert.equal(await refuse({ state: 'late', lateMinutes: null }), sent)
    assert.equal(await refuse({ state: 'late', lateMinutes: 56 }), sent)

    const body = sending([entry(day.lea.id, 'late', { exit }), entry(day.pupilOfMartin.id)])
    await finish(day.teacher, day.maths.id, body)
    const back = entry(day.lea.id, 'late', { seen: 1, exit: { ...exit, returnMinute: 510 } })
    await finish(day.teacher, day.maths.id, sending([back]))
    const { pupils } = await day.read()
    assert.deepEqual(pupils[0].attendance.exit, {
      to: 'infirmary',
      minute: 500,
      returnMinute: 510,
    })
  })

  test('tell who was absent just before, and who is new', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const tom = await createPerson('Tom', 'Olivier')
    await Enrolment.create({
      pupilId: tom.id,
      groupId: day.classB.id,
      kind: 'class',
      startsOn: '2026-10-02',
    })
    const pupils = [entry(day.lea.id, 'absent'), entry(day.pupilOfMartin.id), entry(tom.id)]
    await finish(day.teacher, day.maths.id, sending(pupils))
    at('09:05')
    const zoe = await signInAs(client, day.zoe.id)
    const english = await day.lessonOf(day.courses.english.id)
    const { pupils: next } = await day.read(zoe, english.id)
    assert.deepEqual(
      next.map((one: any) => [one.firstName, one.absentSince, one.joinedOn]),
      [
        ['Léa', 480, null],
        ['Tom', null, '2026-10-02'],
        ['Nina', null, null],
      ]
    )
  })

  test('list the lessons of the day of the teacher', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const list = async () => {
      const { lessons } = await dataOf(day.teacher, 'GET', '/api/roll-calls/today')
      return lessons
    }
    const [first, ...others] = await list()
    assert.lengthOf(others, 0)
    assert.equal(first.id, day.maths.id)
    assert.isNull(first.rollCall)

    const pupils = [entry(day.lea.id, 'late'), entry(day.pupilOfMartin.id, 'absent')]
    await finish(day.teacher, day.maths.id, sending(pupils))
    const [{ rollCall }] = await list()
    assert.deepInclude(rollCall, { isFinished: true, absent: 1, late: 1 })
    const answer = await day.teacher.send('GET', '/api/roll-calls/today')
    assert.notInclude(JSON.stringify(answer.body()), 'Nina')
  })

  test('close the lesson to what would move or remove it', async ({ client, assert }) => {
    const day = await openRollCall(client)
    await finish(day.teacher, day.maths.id, sending(everybody(day)))
    const act = (method: 'PUT' | 'POST', path: string, values: object = {}) =>
      day.act(method, day.maths, path, values, day.browser)
    assert.equal(await act('PUT', 'cancellation'), 'E_LESSON_CALLED')
    assert.equal(await act('PUT', 'place', { day: MONDAY, startMinute: 670 }), 'E_LESSON_CALLED')
    assert.equal(await act('POST', 'restore'), 'E_LESSON_CALLED')
    const other = await day.lessonOf(day.courses.english.id)
    const exchange = { other: { id: other.id, version: other.version } }
    assert.equal(await act('POST', 'exchange', exchange), 'E_LESSON_CALLED')
    const choice = { teacherId: day.ali.id, absentId: day.martin.id }
    assert.notEqual(await act('PUT', 'substitute', choice), 'E_LESSON_CALLED')
  })

  test('are written once when two people finish together', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const send = (state: string) =>
      codeOf(
        day.teacher,
        'PUT',
        `/api/occurrences/${day.maths.id}/roll-call`,
        sending([entry(day.lea.id, state), entry(day.pupilOfMartin.id)])
      )
    assert.deepEqual(await Promise.all([send('absent'), send('present')]), [null, null])
    assert.lengthOf(await RollCall.all(), 1)
    assert.lengthOf(await Attendance.all(), 2)
    assert.lengthOf(await AttendanceChange.query().where('isApplied', false), 1)
  })

  test('refuse the same pupil twice', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const twice = sending([entry(day.lea.id), entry(day.lea.id, 'absent')])
    assert.equal(await refusalOf(day.teacher, day.maths.id, twice), 'VALIDATION_ERROR')
    assert.equal(await refusalOf(day.teacher, randomUUID(), sending([])), 'E_LESSON_NOT_FOUND')
  })

  test('keep a pupil who has left the class or the course since', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const pupils = [entry(day.lea.id, 'absent'), entry(day.pupilOfMartin.id)]
    await finish(day.teacher, day.maths.id, sending(pupils))
    const removal = { pupilIds: [day.lea.id] }
    const url = `/api/groups/${day.classB.id}/pupils/remove`
    assert.isNull(await codeOf(day.browser, 'POST', url, removal))
    assert.deepEqual(await day.statesOf(), { Léa: 'absent', Nina: 'present' })

    const other = await addGroup(day.yearId, 'Autre groupe', [])
    await day.courses.maths.related('groups').sync({ [other.id]: { school_year_id: day.yearId } })
    assert.deepEqual(await day.statesOf(), { Léa: 'absent', Nina: 'present' })
    const { pupils: read } = await day.read()
    assert.isNull(read[0].joinedOn)
    const lea = `/api/occurrences/${day.maths.id}/roll-call/pupils/${day.lea.id}`
    assert.isNull(await codeOf(day.browser, 'PUT', lea, noteOne(day.lea.id, { seen: 1 })))
    assert.deepEqual(await day.statesOf(), { Léa: 'present', Nina: 'present' })
  })

  test('wait for the end of a change of the timetable', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const trx = await db.transaction()
    await lockOpenYear(day.yearId, trx)
    const sent = finish(day.teacher, day.maths.id, sending(everybody(day)))
    await setTimeout(400)
    const before = await RollCall.all()
    await trx.commit()
    await sent
    assert.lengthOf(before, 0)
    assert.lengthOf(await RollCall.all(), 1)
  })

  test('write the pupils in the order of the other changes', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const ids = [day.lea.id, day.pupilOfMartin.id].sort()
    const pupils = ids.toReversed().map((id) => entry(id))
    await finish(day.teacher, day.maths.id, sending(pupils))
    const rows = await db.from('attendances').select('pupil_id').orderByRaw('ctid')
    assert.deepEqual(
      rows.map((row) => row.pupil_id),
      ids
    )
  })

  test('refuse the identifier of a sending with another content', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const { lea, maths } = day
    const id = randomUUID()
    const url = `/api/occurrences/${maths.id}/roll-call/pupils/${lea.id}`
    const noted = { ...noteOne(lea.id, { state: 'absent' }), id }
    await dataOf(day.browser, 'PUT', url, noted)
    await dataOf(day.browser, 'PUT', url, noted)
    const other = { ...noted, state: 'present' }
    assert.equal(await codeOf(day.browser, 'PUT', url, other), 'E_SENDING_KNOWN')
    const list = sending([entry(lea.id, 'absent')], id)
    assert.equal(await refusalOf(day.browser, maths.id, list), 'E_SENDING_KNOWN')

    const known = sending(everybody(day))
    await finish(day.teacher, maths.id, known)
    await finish(day.teacher, maths.id, { ...known, pupils: known.pupils.toReversed() })
  })
})
