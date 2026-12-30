import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import app from '@adonisjs/core/services/app'
import testUtils from '@adonisjs/core/services/test_utils'
import type { ApiClient } from '@japa/api-client'
import Absence from '#models/absence'
import AbsenceReason from '#models/absence_reason'
import GroupAbsence from '#models/group_absence'
import StaffRole from '#models/staff_role'
import AttendancePurgeService from '#services/attendance/attendance_purge_service'
import type { TestBrowser } from '#tests/helpers/browser'
import { MONDAY } from '#tests/helpers/days'
import { signInStaff } from '#tests/helpers/family'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { at, entry, finish, openRollCall, sending, separateLevels } from '#tests/helpers/roll_calls'
import { onSchoolDay } from '#tests/helpers/school_day'
import { renewSession, signInAs } from '#tests/helpers/signed_in'

const NEXT_MONDAY = '2026-10-12'
const MONTH = '2026-10'
const THRESHOLDS = `/api/attendance/thresholds/${MONTH}`
const SETTINGS = '/api/attendance/settings'
const USUAL = {
  rollCallDelay: 15,
  reminderDays: 8,
  halfDayCut: 780,
  firstThreshold: 4,
  secondThreshold: 10,
  countsPartHalfDays: false,
}

type Morning = [maths: string | null, english: string | null, spanish: string | null]

/**
 * The end of a Monday morning, that the school life can call for Nina and Léa
 */
async function openMorning(client: ApiClient) {
  const day = await openRollCall(client, '11:30')
  const nina = day.pupilOfMartin.id
  const { browser } = day.school
  const call = async (states: Morning, date = MONDAY) => {
    const ids = [day.courses.maths.id, day.courses.english.id, day.courses.spanish.id]
    for (const [index, state] of states.entries()) {
      if (!state) continue
      const lesson = await day.lessonOf(ids[index], date)
      await finish(browser, lesson.id, sending([entry(nina, state), entry(day.lea.id)]))
    }
  }
  const goToNextMonday = async () => {
    at('11:30', NEXT_MONDAY)
    await renewSession(client, browser, day.school.person.id)
    await renewSession(client, day.browser, day.manager.id)
  }
  const history = (id = nina) => dataOf(browser, 'GET', `/api/pupils/${id}/attendance`)
  const configure = (values: object) =>
    codeOf(day.browser, 'PUT', SETTINGS, { ...USUAL, ...values })
  const accept = async (isCounted: boolean) => {
    const reason = await AbsenceReason.create({
      ...{ name: `Compte ${isCounted}`, position: 80, isValid: true, isCounted },
      ...{ isHealth: false, isShownToFamily: true },
    })
    const row = await Absence.findByOrFail('pupilId', nina)
    await row.merge({ reasonId: reason.id, schoolState: 'accepted' }).save()
  }
  return { ...day, nina, call, goToNextMonday, history, configure, accept }
}

const reachedBy = async (browser: TestBrowser) => {
  const { pupils } = await dataOf(browser, 'GET', THRESHOLDS)
  return pupils
}

const handle = (browser: TestBrowser, pupilId: string, values: object = {}) =>
  codeOf(browser, 'PUT', THRESHOLDS, { pupilId, threshold: 1, isHandled: true, ...values })

test.group('Half-days | pupil', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('counts what was missed in whole and in part', async ({ client, assert }) => {
    const day = await openMorning(client)
    await day.call(['absent', 'absent', 'absent'])
    await day.goToNextMonday()
    await day.call(['present', 'absent', 'late'], NEXT_MONDAY)
    const { halfDays, months } = await day.history()
    assert.deepEqual(halfDays, [
      { date: NEXT_MONDAY, part: 'morning', missed: 'part', unexcused: 'part', isToCheck: false },
      { date: MONDAY, part: 'morning', missed: 'whole', unexcused: 'whole', isToCheck: false },
    ])
    assert.deepEqual(months, [
      {
        month: MONTH,
        missed: { whole: 1, part: 1 },
        unexcused: { whole: 1, part: 1 },
        toCheck: 0,
        reached: 0,
        handled: null,
      },
    ])
  })

  test('does not count a delay, nor a cancelled lesson, nor one of a class that is out', async ({
    client,
    assert,
  }) => {
    const day = await openMorning(client)
    await day.call(['absent', 'absent', null])
    const missed = async () => {
      const { halfDays } = await day.history()
      return halfDays.map((one: any) => [one.missed, one.isToCheck])
    }
    assert.deepEqual(await missed(), [['part', true]])
    const spanish = await day.lessonOf(day.courses.spanish.id)
    await spanish.merge({ isCancelled: true }).save()
    assert.deepEqual(await missed(), [['whole', false]])
    await spanish.merge({ isCancelled: false }).save()
    await GroupAbsence.create({
      ...{ groupId: day.classB.id, startsOn: MONDAY, endsOn: MONDAY },
      ...{ startMinute: 610, endMinute: 700, schoolYearId: day.classB.schoolYearId },
      declaredBy: day.manager.id,
    })
    assert.deepEqual(await missed(), [['whole', false]])
  })

  test('only excuses what the school has accepted, with a reason that does not count', async ({
    client,
    assert,
  }) => {
    const day = await openMorning(client)
    await day.call(['absent', 'absent', 'absent'])
    const unexcused = async () => {
      const { halfDays } = await day.history()
      return halfDays[0].unexcused
    }
    await day.accept(true)
    assert.equal(await unexcused(), 'whole')
    await day.accept(false)
    assert.isNull(await unexcused())
  })

  test('stays the same once the reasons are erased', async ({ client, assert }) => {
    const day = await openMorning(client)
    await day.call(['absent', 'absent', 'absent'])
    await day.accept(true)
    const purge = await app.container.make(AttendancePurgeService)
    const { absences } = await purge.run(DateTime.now().plus({ years: 1, days: 1 }))
    assert.isAbove(absences, 0)
    const { halfDays } = await day.history()
    assert.equal(halfDays[0].unexcused, 'whole')
  })
})

test.group('Half-days | thresholds', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('lists who has reached one, until somebody has handled it', async ({ client, assert }) => {
    const day = await openMorning(client)
    const { browser } = day.school
    const read = () => reachedBy(browser)
    await day.call(['absent', 'absent', 'absent'])
    assert.deepEqual(await read(), [])

    assert.isNull(await day.configure({ firstThreshold: 1, secondThreshold: 2 }))
    const [found] = await read()
    assert.equal(found.pupil.firstName, 'Nina')
    assert.deepInclude(found, { reached: 1, waiting: 0, toCheck: 0, handled: null })
    assert.deepEqual(found.unexcused, { whole: 1, part: 0 })

    assert.isNull(await handle(browser, day.nina))
    const [after] = await read()
    assert.equal(after.handled.by.lastName, day.school.person.lastName)
    const { months } = await day.history()
    assert.deepEqual([months[0].reached, months[0].handled], [1, after.handled])
    assert.isNull(await handle(browser, day.nina))
    assert.isNull(await handle(browser, day.nina, { isHandled: false }))
    const [undone] = await read()
    assert.isNull(undone.handled)
    assert.isNull(await handle(browser, day.nina))

    await day.goToNextMonday()
    await day.call(['absent', 'absent', 'absent'], NEXT_MONDAY)
    const [second] = await read()
    assert.deepInclude(second, { reached: 2, handled: null })
    assert.isNull(await handle(browser, day.nina, { threshold: 2 }))
    const [last] = await read()
    assert.isNotNull(last.handled)
  })

  test('tells what waits for the school', async ({ client, assert }) => {
    const day = await openMorning(client)
    await day.call(['absent', 'absent', 'absent'])
    await day.configure({ firstThreshold: 1 })
    const row = await Absence.findByOrFail('pupilId', day.nina)
    await row.merge({ familyState: 'justified' }).save()
    const [found] = await reachedBy(day.school.browser)
    assert.equal(found.waiting, 1)
  })

  test('stay in the levels of a role, and out of the own family', async ({ client, assert }) => {
    const day = await openMorning(client)
    await day.call(['absent', 'absent', 'absent'])
    await day.configure({ firstThreshold: 1 })
    const { first, second } = await separateLevels(day)
    const other = await signInStaff(client, 'school_life', [first.id])
    assert.deepEqual(await reachedBy(other.browser), [])
    assert.equal(await handle(other.browser, day.nina), 'E_PUPIL_NOT_FOUND')
    const same = await signInStaff(client, 'school_life', [second.id])
    assert.lengthOf(await reachedBy(same.browser), 1)

    const lesson = await day.lessonOf(day.courses.maths.id)
    const url = `/api/occurrences/${lesson.id}/roll-call/pupils/${day.lea.id}`
    const { id, deviceTime } = sending([])
    const { pupilId: _id, ...note } = entry(day.lea.id, 'absent', { seen: 1 })
    await dataOf(day.school.browser, 'PUT', url, { id, deviceTime, ...note })
    await day.configure({ firstThreshold: 1, countsPartHalfDays: true })
    assert.lengthOf(await reachedBy(day.school.browser), 2)
    await StaffRole.create({ personId: day.martin.id, role: 'school_life', startsOn: '2026-09-01' })
    const parent = await signInAs(client, day.martin.id)
    const { pupils } = await dataOf(parent, 'GET', THRESHOLDS)
    assert.deepEqual(
      pupils.map((one: any) => one.pupil.firstName),
      ['Nina']
    )
    assert.equal(await handle(parent, day.lea.id), 'E_OWN_FAMILY')
  })

  test('are closed to the others, and set by the management', async ({ client, assert }) => {
    const day = await openMorning(client)
    for (const role of ['supervisor', 'admin'] as const) {
      const { browser } = await signInStaff(client, role)
      assert.equal(await codeOf(browser, 'GET', THRESHOLDS), 'E_RIGHT_MISSING')
      assert.equal(await handle(browser, day.nina), 'E_RIGHT_MISSING')
    }
    assert.equal(await codeOf(day.teacher, 'GET', THRESHOLDS), 'E_RIGHT_MISSING')
    assert.deepEqual(await dataOf(day.browser, 'GET', SETTINGS), USUAL)
    assert.equal(await day.configure({ firstThreshold: 10 }), 'VALIDATION_ERROR')
    assert.equal(await day.configure({ halfDayCut: 300 }), 'VALIDATION_ERROR')
    const wrong = '/api/attendance/thresholds/2026-13'
    assert.equal(await codeOf(day.school.browser, 'GET', wrong), 'VALIDATION_ERROR')
  })
})

test.group('Half-days | export', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  const url = (list: string) => `/api/${list}/export?from=${MONDAY}&to=${NEXT_MONDAY}`

  test('writes the absences and the half-days, without any reason of health', async ({
    client,
    assert,
  }) => {
    const day = await openMorning(client)
    await day.call(['absent', 'absent', 'absent'])
    const ill = await AbsenceReason.create({
      ...{ name: 'Hospitalisée', position: 90, isValid: true, isCounted: false },
      ...{ isHealth: true, isShownToFamily: true },
    })
    const row = await Absence.findByOrFail('pupilId', day.nina)
    await row.merge({ reasonId: ill.id, schoolState: 'accepted', comment: 'Secret' }).save()

    const absences = await dataOf(day.school.browser, 'GET', url('absences'))
    assert.include(absences.content, '"05/10/2026";"8 h 00"')
    assert.include(absences.content, '"Acceptée";"Santé"')
    assert.notInclude(absences.content, 'Hospitalisée')
    assert.notInclude(absences.content, 'Secret')

    const halves = await dataOf(day.school.browser, 'GET', url('half-days'))
    assert.include(halves.content, '"2de B";"10/2026";"1";"0";"0";"0";"0"')
  })

  test('is closed to those who do not handle the absences', async ({ client, assert }) => {
    const day = await openMorning(client)
    for (const list of ['absences', 'half-days']) {
      assert.equal(await codeOf(day.teacher, 'GET', url(list)), 'E_RIGHT_MISSING')
      const long = `/api/${list}/export?from=2024-01-01&to=${MONDAY}`
      assert.equal(await codeOf(day.school.browser, 'GET', long), 'VALIDATION_ERROR')
    }
  })
})

test.group('Exemptions', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  const exempt = async (day: Awaited<ReturnType<typeof openMorning>>, values: object = {}) => {
    const { subjectId } = day.courses.english
    const period = { startsOn: MONDAY, endsOn: NEXT_MONDAY, mustAttend: false }
    return { pupilId: day.nina, subjectId, ...period, ...values }
  }

  test('shows the teacher who is exempted, and who comes all the same', async ({
    client,
    assert,
  }) => {
    const day = await openMorning(client)
    const { browser } = day.school
    const english = await day.lessonOf(day.courses.english.id)
    const shown = async (id = english.id) => {
      const { pupils } = await day.read(browser, id)
      return pupils.find(({ id: one }: any) => one === day.nina).exemption
    }
    assert.isNull(await shown())
    const { id } = await dataOf(browser, 'POST', '/api/exemptions', await exempt(day))
    assert.deepEqual(await shown(), { mustAttend: false })
    assert.isNull(await shown(day.maths.id))
    const { subjectId: _s, pupilId: _p, ...values } = await exempt(day, { mustAttend: true })
    assert.isNull(await codeOf(browser, 'PUT', `/api/exemptions/${id}`, values))
    assert.deepEqual(await shown(), { mustAttend: true })
    const { exemptions, subjects } = await day.history()
    assert.lengthOf(exemptions, 1)
    assert.deepInclude(exemptions[0], { id, startsOn: MONDAY, endsOn: NEXT_MONDAY })
    assert.include(
      subjects.map(({ name }: any) => name),
      'Anglais'
    )
    assert.isNull(await codeOf(browser, 'DELETE', `/api/exemptions/${id}`))
    assert.isNull(await shown())
  })

  test('takes away the absences of its lessons, and gives them back', async ({
    client,
    assert,
  }) => {
    const day = await openMorning(client)
    const { browser } = day.school
    await day.call(['present', 'absent', 'present'])
    const live = async () => {
      const { absences, halfDays } = await day.history()
      return [absences.filter((one: any) => !one.isVoided).length, halfDays.length]
    }
    assert.deepEqual(await live(), [1, 1])
    const { id } = await dataOf(browser, 'POST', '/api/exemptions', await exempt(day))
    assert.deepEqual(await live(), [0, 0])
    assert.isNull(await codeOf(browser, 'DELETE', `/api/exemptions/${id}`))
    assert.deepEqual(await live(), [1, 1])
  })

  test('leaves the rest of a half-day whole', async ({ client, assert }) => {
    const day = await openMorning(client)
    await day.call(['absent', null, 'absent'])
    await dataOf(day.school.browser, 'POST', '/api/exemptions', await exempt(day))
    const { halfDays } = await day.history()
    assert.equal(halfDays[0].missed, 'whole')
  })

  test('is one at a time for a subject, in the right order', async ({ client, assert }) => {
    const day = await openMorning(client)
    const add = async (values?: object) =>
      codeOf(day.school.browser, 'POST', '/api/exemptions', await exempt(day, values))
    assert.isNull(await add())
    assert.equal(await add({ startsOn: NEXT_MONDAY, endsOn: '2026-11-01' }), 'E_EXEMPTION_OVERLAP')
    assert.equal(await add({ endsOn: '2026-10-01' }), 'VALIDATION_ERROR')
    assert.equal(await add({ endsOn: '2028-10-01' }), 'VALIDATION_ERROR')
    const nobody = { pupilId: day.manager.id }
    assert.equal(await add(nobody), 'E_PUPIL_NOT_FOUND')
  })

  test('is only for those who handle the absences of this pupil', async ({ client, assert }) => {
    const day = await openMorning(client)
    const url = '/api/exemptions'
    assert.equal(await codeOf(day.teacher, 'POST', url, await exempt(day)), 'E_RIGHT_MISSING')
    const { first } = await separateLevels(day)
    const other = await signInStaff(client, 'school_life', [first.id])
    const { id } = await dataOf(day.school.browser, 'POST', url, await exempt(day))
    assert.equal(await codeOf(other.browser, 'POST', url, await exempt(day)), 'E_PUPIL_NOT_FOUND')
    assert.equal(await codeOf(other.browser, 'DELETE', `${url}/${id}`), 'E_PUPIL_NOT_FOUND')
    await StaffRole.create({ personId: day.martin.id, role: 'school_life', startsOn: '2026-09-01' })
    const parent = await signInAs(client, day.martin.id)
    const own = await exempt(day, { pupilId: day.lea.id })
    assert.equal(await codeOf(parent, 'POST', url, own), 'E_OWN_FAMILY')
  })
})
