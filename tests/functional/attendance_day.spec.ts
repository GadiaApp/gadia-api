import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import { DateTime } from 'luxon'
import type { ApiClient } from '@japa/api-client'
import Absence from '#models/absence'
import AbsenceReason from '#models/absence_reason'
import DataAccess from '#models/data_access'
import HeadTeacher from '#models/head_teacher'
import StaffRole from '#models/staff_role'
import { signInStaff } from '#tests/helpers/family'
import { MONDAY } from '#tests/helpers/days'
import { lendRights } from '#tests/helpers/loans'
import { codeOf, dataOf } from '#tests/helpers/requests'
import {
  at,
  entry,
  finish,
  openRollCall,
  sending,
  separateLevels,
  type RollCallDay,
} from '#tests/helpers/roll_calls'
import { onSchoolDay } from '#tests/helpers/school_day'
import { renewSession, signInAs } from '#tests/helpers/signed_in'

const DAY = `/api/attendance/days/${MONDAY}`
const SECRET = 'Hospitalisée'

const names = (rows: any[]) => rows.map(({ pupil }) => pupil.firstName)
const lessonsOf = (rows: any[]) => rows.map(({ lesson }) => lesson.subject.name)

/** Nina is away from maths for a reason of health that only some can read, and Léa was late */
async function openMorning(client: ApiClient) {
  const day = await openRollCall(client)
  const nina = day.pupilOfMartin.id
  await finish(
    day.teacher,
    day.maths.id,
    sending([entry(day.lea.id, 'late'), entry(nina, 'absent')])
  )
  const ill = await AbsenceReason.create({
    ...{ name: SECRET, position: 90, isValid: true, isCounted: false },
    ...{ isHealth: true, isShownToFamily: true },
  })
  const absence = await Absence.findByOrFail('pupilId', nina)
  await absence.merge({ reasonId: ill.id, comment: SECRET, schoolState: 'accepted' }).save()
  return { ...day, nina, ill, absence }
}

const assertNoReason = (assert: any, answer: unknown, { ill }: { ill: AbsenceReason }) => {
  const text = JSON.stringify(answer)
  assert.notInclude(text, SECRET)
  assert.notInclude(text, ill.id)
}

const callSpanish = async (day: RollCallDay, states: Record<string, string>) => {
  const spanish = await day.lessonOf(day.courses.spanish.id)
  const list = Object.entries(states).map(([id, state]) => entry(id, state))
  await finish(day.school.browser, spanish.id, sending(list))
}

test.group('Attendance | day', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('says who is away, who was late and what is not called', async ({ client, assert }) => {
    const day = await openMorning(client)
    const read = () => dataOf(day.school.browser, 'GET', DAY)
    const early = await read()
    assert.deepEqual([early.begun, early.called, early.uncalled], [2, 1, []])

    at('09:20')
    const found = await read()
    assert.deepEqual([found.begun, found.called], [3, 1])
    assert.sameMembers(lessonsOf(found.uncalled), ['EPS', 'Anglais'])
    assert.deepEqual(names(found.lates), ['Léa'])
    assert.equal(found.lates[0].minutes, 10)
    const [absence] = found.absences
    assert.deepEqual(names(found.absences), ['Nina'])
    assert.equal(absence.pupil.className, '2de B')
    assert.deepInclude(absence, { startMinute: 480, isOver: false, isJustified: true })
    assert.deepEqual(
      absence.toCheck.map((one: any) => one.subject.name),
      ['Anglais']
    )
    assert.deepInclude(absence.handling, { reasonId: day.ill.id, comment: SECRET })
  })

  test('gives a supervisor this day only, without any reason', async ({ client, assert }) => {
    const day = await openMorning(client)
    const { browser } = await signInStaff(client, 'supervisor')
    const found = await dataOf(browser, 'GET', DAY)
    assert.deepEqual(names(found.absences), ['Nina'])
    assert.isTrue(found.absences[0].isJustified)
    assert.isNull(found.absences[0].handling)
    assertNoReason(assert, found, day)
    const before = '/api/attendance/days/2026-09-28'
    assert.equal(await codeOf(browser, 'GET', before), 'E_RIGHT_MISSING')
    assert.isNull(await codeOf(day.school.browser, 'GET', before))
    const history = `/api/pupils/${day.nina}/attendance`
    assert.equal(await codeOf(browser, 'GET', history), 'E_RIGHT_MISSING')
  })

  test('is closed to the teachers and to the administrator', async ({ client, assert }) => {
    const day = await openMorning(client)
    assert.equal(await codeOf(day.teacher, 'GET', DAY), 'E_RIGHT_MISSING')
    const { browser } = await signInStaff(client, 'admin')
    assert.equal(await codeOf(browser, 'GET', DAY), 'E_RIGHT_MISSING')
    const shown = await day.read()
    assertNoReason(assert, shown, day)
  })

  test('stays in the levels of a role, and hides what is about the own family', async ({
    client,
    assert,
  }) => {
    const day = await openMorning(client)
    const { first } = await separateLevels(day)
    const limited = await signInStaff(client, 'school_life', [first.id])
    at('09:20')
    const found = await dataOf(limited.browser, 'GET', DAY)
    assert.deepEqual([found.absences, found.lates], [[], []])
    assert.deepEqual(lessonsOf(found.uncalled), ['EPS'])

    const url = `/api/occurrences/${day.maths.id}/roll-call/pupils/${day.lea.id}`
    const { id, deviceTime } = sending([])
    const { pupilId: _id, ...note } = entry(day.lea.id, 'absent', { seen: 1 })
    await dataOf(day.school.browser, 'PUT', url, { id, deviceTime, ...note })
    await StaffRole.create({ personId: day.martin.id, role: 'school_life', startsOn: '2026-09-01' })
    const parent = await signInAs(client, day.martin.id)
    const { absences } = await dataOf(parent, 'GET', DAY)
    const lea = absences.find(({ pupil }: any) => pupil.firstName === 'Léa')
    assert.deepEqual([lea.isRelative, lea.handling], [true, null])
    const history = `/api/pupils/${day.lea.id}/attendance`
    assert.equal(await codeOf(parent, 'GET', history), 'E_OWN_FAMILY')
  })

  test('shows who went out and did not come back', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const exit = { to: 'infirmary', minute: 485, returnMinute: null }
    await finish(day.teacher, day.maths.id, sending([entry(day.lea.id, 'present', { exit })]))
    const read = () => dataOf(day.school.browser, 'GET', DAY)
    const before = await read()
    assert.deepEqual(names(before.out), ['Léa'])
    assert.deepInclude(before.out[0], { to: 'infirmary', minute: 485 })
    at('10:20')
    await callSpanish(day, {
      [day.lea.id]: 'present',
      [day.pupilOfMartin.id]: 'present',
      [day.paul.id]: 'present',
    })
    const after = await read()
    assert.deepEqual(after.out, [])
  })

  test('tells when a list was made and when it came', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const deviceTime = DateTime.now().toISO()!
    at('09:05')
    const list = [entry(day.lea.id), entry(day.pupilOfMartin.id)]
    await finish(day.teacher, day.maths.id, { ...sending(list), deviceTime })
    const { lateLists } = await dataOf(day.school.browser, 'GET', DAY)
    assert.lengthOf(lateLists, 1)
    const [{ madeAt, receivedAt }] = lateLists
    const wait = DateTime.fromISO(receivedAt).diff(DateTime.fromISO(madeAt)).as('minutes')
    assert.closeTo(wait, 55, 0.5)
  })

  test('leaves one line an hour for each person who watches it', async ({ client, assert }) => {
    const day = await openMorning(client)
    const count = async () => {
      const lines = await DataAccess.query().where('action', 'attendance.day')
      return lines.length
    }
    for (let turn = 0; turn < 3; turn++) await dataOf(day.school.browser, 'GET', DAY)
    assert.equal(await count(), 1)
    await dataOf(day.browser, 'GET', DAY)
    assert.equal(await count(), 2)
    at('09:20')
    await dataOf(day.school.browser, 'GET', DAY)
    assert.equal(await count(), 3)
  })

  test('waits as long as the management wants', async ({ client, assert }) => {
    const day = await openMorning(client)
    at('09:07')
    const read = () => dataOf(day.school.browser, 'GET', DAY)
    const before = await read()
    assert.deepEqual(lessonsOf(before.uncalled), ['EPS'])
    const url = '/api/attendance/settings'
    const usual = {
      ...{
        rollCallDelay: 15,
        reminderDays: 8,
        halfDayCut: 780,
        firstThreshold: 4,
        secondThreshold: 10,
      },
      countsPartHalfDays: false,
    }
    const body = { ...usual, rollCallDelay: 5, reminderDays: 8 }
    assert.deepEqual(await dataOf(day.browser, 'GET', url), usual)
    assert.equal(await codeOf(day.school.browser, 'GET', url), 'E_RIGHT_MISSING')
    assert.equal(await codeOf(day.school.browser, 'PUT', url, body), 'E_RIGHT_MISSING')
    assert.isNull(await codeOf(day.browser, 'PUT', url, body))
    const after = await read()
    assert.equal(after.rollCallDelay, 5)
    assert.deepEqual(await dataOf(day.browser, 'GET', url), body)
    assert.sameMembers(lessonsOf(after.uncalled), ['EPS', 'Anglais'])
    assert.equal(
      await codeOf(day.browser, 'PUT', url, { ...usual, rollCallDelay: 0, reminderDays: 8 }),
      'VALIDATION_ERROR'
    )
  })
})

test.group('Attendance | history and class', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('show the year of a pupil to the school life', async ({ client, assert }) => {
    const day = await openMorning(client)
    const found = await dataOf(day.school.browser, 'GET', `/api/pupils/${day.nina}/attendance`)
    assert.equal(found.pupil.className, '2de B')
    const [absence] = found.absences
    assert.deepInclude(absence, { date: MONDAY, isJustified: true, isVoided: false })
    assert.deepEqual(
      absence.missed.map((one: any) => one.subject.name),
      ['Mathématiques']
    )
    assert.equal(absence.handling.comment, SECRET)
    const lea = await dataOf(day.school.browser, 'GET', `/api/pupils/${day.lea.id}/attendance`)
    assert.deepEqual([lea.absences, lea.lates.length], [[], 1])
    const { first } = await separateLevels(day)
    const { browser } = await signInStaff(client, 'school_life', [first.id])
    const url = `/api/pupils/${day.nina}/attendance`
    assert.equal(await codeOf(browser, 'GET', url), 'E_PUPIL_NOT_FOUND')
  })

  test('show the week of their class to the head teachers, without any reason', async ({
    client,
    assert,
  }) => {
    const day = await openMorning(client)
    const url = `/api/attendance/classes/${MONDAY}`
    assert.equal(await codeOf(day.teacher, 'GET', url), 'E_RIGHT_MISSING')
    const head = await HeadTeacher.create({
      ...{ teacherId: day.martin.id, groupId: day.classB.id },
      startsOn: '2026-09-01',
    })
    const found = await dataOf(day.teacher, 'GET', url)
    assert.deepEqual([names(found.absences), names(found.lates)], [['Nina'], ['Léa']])
    assert.isTrue(found.absences[0].isJustified)
    assert.notProperty(found.absences[0], 'handling')
    assertNoReason(assert, found, day)
    at('10:20')
    await callSpanish(day, {
      [day.lea.id]: 'present',
      [day.pupilOfMartin.id]: 'present',
      [day.paul.id]: 'absent',
    })
    const later = await dataOf(day.teacher, 'GET', url)
    assert.deepEqual(names(later.absences), ['Nina'])
    await head.merge({ endsOn: '2026-10-04' }).save()
    assert.equal(await codeOf(day.teacher, 'GET', url), 'E_RIGHT_MISSING')
  })

  test('open a past roll call to whoever was only lent its correction', async ({
    client,
    assert,
  }) => {
    const day = await openMorning(client)
    const { person, browser } = await signInStaff(client, 'supervisor')
    at('08:00', '2026-10-06')
    await lendRights(day.school.person.id, person.id, 'attendance.correct')
    await renewSession(client, browser, person.id)
    const url = `/api/occurrences/${day.maths.id}/roll-call`
    assert.isNull(await codeOf(browser, 'GET', url))
    const list = sending([entry(day.nina, 'present', { seen: 1 })])
    const { kept } = await finish(browser, day.maths.id, list)
    assert.deepEqual(kept, [])
    await renewSession(client, day.school.browser, day.school.person.id)
    const states = await day.statesOf(day.school.browser)
    assert.equal(states.Nina, 'present')
    const today = await day.lessonOf(day.courses.maths.id, '2026-10-12')
    assert.equal(
      await codeOf(browser, 'GET', `/api/occurrences/${today.id}/roll-call`),
      'E_LESSON_NOT_FOUND'
    )
  })
})
