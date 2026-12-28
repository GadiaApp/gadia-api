import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import type { ApiClient } from '@japa/api-client'
import Absence from '#models/absence'
import LeaveRule from '#models/leave_rule'
import LunchRule from '#models/lunch_rule'
import StaffRole from '#models/staff_role'
import type { TestBrowser } from '#tests/helpers/browser'
import { MONDAY } from '#tests/helpers/days'
import { signInStaff } from '#tests/helpers/family'
import { codeOf, dataOf, pick } from '#tests/helpers/requests'
import { at, entry, finish, openRollCall, sending, separateLevels } from '#tests/helpers/roll_calls'
import { onSchoolDay } from '#tests/helpers/school_day'
import { renewSession, signInAs } from '#tests/helpers/signed_in'

const RULES = '/api/leave-rules'
const NEXT_DAY = '2026-10-06'

/** 1re A has nothing between sport, at 8:00, and Spanish, at 10:10 */
const NINE = `/api/study/${MONDAY}/540/595`
const TEN = `/api/study/${MONDAY}/610/665`
const STUDY = `${NINE}/study`
const LIBRARY = `${NINE}/library`

async function openStudy(client: ApiClient, hour = '09:20') {
  const day = await openRollCall(client, hour)
  const { person, browser } = await signInStaff(client, 'supervisor')
  const ids = { paul: day.paul.id, oscar: day.classmateOfPaul.id, nina: day.pupilOfMartin.id }
  const set = (pupilIds: string[], values: object, from: TestBrowser = day.school.browser) =>
    codeOf(from, 'PUT', RULES, { pupilIds, ...values })
  const ask = (name: string, from = browser) =>
    pick(dataOf(from, 'GET', `/api/gate?name=${encodeURIComponent(name)}`), ({ pupils }) =>
      Object.fromEntries(pupils.map(({ pupil, answer }: any) => [pupil.firstName, answer]))
    )
  const list = (url = STUDY, from = browser) =>
    pick(dataOf(from, 'GET', url), ({ pupils }) => pupils as any[])
  const names = (url = STUDY) =>
    pick(list(url), (pupils) => pupils.map(({ pupil }: any) => pupil.firstName))
  const cancelEnglish = async () => {
    at('08:55')
    const lesson = await day.lessonOf(day.courses.english.id)
    const refusal = await day.act('PUT', lesson, 'cancellation', { isUrgent: true })
    at(hour)
    return refusal
  }
  const write = (values: object, url = STUDY, from = browser) =>
    codeOf(from, 'PUT', url, { version: 0, present: [], absent: [], ...values })
  return {
    ...day,
    supervisor: person,
    browser,
    ids,
    set,
    ask,
    list,
    names,
    write,
    cancelEnglish,
  }
}

test.group('Leave rules', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('are written for several pupils, and keep what was true before', async ({
    client,
    assert,
  }) => {
    const { school, classOfPaul, ids, set } = await openStudy(client)
    assert.isNull(await set([ids.paul, ids.oscar], { regime: 'external' }))
    assert.isNull(await set([ids.oscar], { permission: 'usual' }))
    assert.lengthOf(await LeaveRule.all(), 2)

    at('09:20', NEXT_DAY)
    await renewSession(client, school.browser, school.person.id)
    assert.isNull(await set([ids.oscar], { regime: 'half_board' }))
    assert.isNull(await set([ids.oscar], { regime: 'half_board' }))
    const rows = await LeaveRule.query().where('pupilId', ids.oscar).orderBy('startsOn')
    assert.deepEqual(
      rows.map(({ regime, permission, startsOn, endsOn }) => [
        regime,
        permission,
        startsOn,
        endsOn,
      ]),
      [
        ['external', 'usual', MONDAY, MONDAY],
        ['half_board', 'usual', NEXT_DAY, null],
      ]
    )
    const { pupils } = await dataOf(
      school.browser,
      'GET',
      `/api/groups/${classOfPaul.id}/leave-rules`
    )
    assert.deepEqual(
      pupils.map((one: any) => [one.pupil.firstName, one.regime, one.permission]),
      [
        ['Paul', 'external', null],
        ['Oscar', 'half_board', 'usual'],
      ]
    )
  })

  test('belong to those who handle the absences of the pupil', async ({ client, assert }) => {
    const day = await openStudy(client)
    const { classB, classOfPaul, ids, set, browser, teacher, school } = day
    const one = { permission: 'actual' }
    assert.equal(await set([ids.paul], one, browser), 'E_RIGHT_MISSING')
    assert.equal(await set([ids.paul], one, teacher), 'E_RIGHT_MISSING')
    assert.equal(await set([ids.paul], {}), 'VALIDATION_ERROR')

    const { second } = await separateLevels(day)
    await StaffRole.query().where('personId', school.person.id).delete()
    const limited = await signInStaff(client, 'school_life', [second.id])
    assert.isNull(await set([ids.nina], one, limited.browser))
    assert.equal(await set([ids.nina, ids.paul], one, limited.browser), 'E_PUPIL_NOT_FOUND')
    const read = (id: string) => codeOf(limited.browser, 'GET', `/api/groups/${id}/leave-rules`)
    assert.isNull(await read(classB.id))
    assert.isNotNull(await read(classOfPaul.id))
  })

  test('are read by the pupil and the guardians', async ({ client, assert }) => {
    const { ids, set, paul, marc, school } = await openStudy(client)
    await set([ids.paul], { regime: 'half_board', permission: 'usual' })
    const leave = { regime: 'half_board', permission: 'usual' }
    for (const person of [paul, marc]) {
      const { children } = await dataOf(
        await signInAs(client, person.id),
        'GET',
        '/api/family/attendance'
      )
      assert.deepEqual(children.find(({ pupil }: any) => pupil.id === ids.paul).leave, leave)
    }
    const history = await dataOf(school.browser, 'GET', `/api/pupils/${ids.paul}/attendance`)
    assert.deepEqual(history.leave, leave)
  })
})

test.group('Gate', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('tells who can go out now, and never why', async ({ client, assert }) => {
    const { ids, set, ask, browser } = await openStudy(client)
    assert.deepEqual(await ask('oscar'), { Oscar: 'stay' })
    await set([ids.oscar], { regime: 'external', permission: 'usual' })
    assert.deepEqual(await ask('Vidal Osc'), { Oscar: 'leave' })
    assert.deepEqual(await ask('nina'), { Nina: 'stay' })
    const { pupils } = await dataOf(browser, 'GET', '/api/gate?name=oscar')
    assert.sameMembers(Object.keys(pupils[0]), ['pupil', 'answer'])
    assert.deepEqual(await ask('claire'), {})
    assert.equal(await codeOf(browser, 'GET', '/api/gate?name=o'), 'VALIDATION_ERROR')
  })

  test('follows a cancelled lesson, an outing and an announced absence', async ({
    client,
    assert,
  }) => {
    const day = await openStudy(client)
    const { ids, set, ask, cancelEnglish, marc } = day
    await set([ids.nina], { regime: 'external', permission: 'usual' })
    assert.isNull(await cancelEnglish())
    assert.deepEqual(await ask('nina'), { Nina: 'stay' })
    await set([ids.nina], { permission: 'actual' })
    assert.deepEqual(await ask('nina'), { Nina: 'leave' })

    const father = await signInAs(client, marc.id)
    const announced = await codeOf(father, 'POST', `/api/family/pupils/${ids.paul}/statements`, {
      ...{ startsOn: MONDAY, startMinute: 540, endsOn: MONDAY, endMinute: 600 },
      text: 'Rendez-vous',
    })
    assert.isNull(announced)
    assert.deepEqual(await ask('paul'), { Paul: 'ask' })

    await day.declareOuting()
    at('10:20')
    const out = await signInStaff(client, 'supervisor')
    assert.deepEqual(await ask('nina', out.browser), { Nina: 'ask' })
  })
})

test.group('Study periods', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('wait for the pupils without a lesson', async ({ client, assert }) => {
    const { browser, names, cancelEnglish, yearId } = await openStudy(client)
    assert.deepEqual(await names(), ['Paul', 'Oscar'])
    assert.deepEqual(await names(LIBRARY), [])
    assert.deepEqual(await names(`${TEN}/study`), [])
    assert.isNull(await cancelEnglish())
    assert.deepEqual(await names(), ['Léa', 'Paul', 'Nina', 'Oscar'])
    const { slots } = await dataOf(browser, 'GET', `/api/study/${MONDAY}`)
    assert.deepEqual(
      slots.map(({ expected }: any) => expected),
      [0, 4, 0, 0, 0, 0]
    )
    const lunch = { startMinute: 540, endMinute: 600, freeMinutes: 30, isRequired: true }
    await LunchRule.create({ schoolYearId: yearId, ...lunch })
    assert.deepEqual(await names(), ['Léa', 'Nina'])
  })

  test('are called, corrected, and become absences', async ({ client, assert }) => {
    const { ids, list, write, school } = await openStudy(client)
    assert.isNull(await write({ present: [ids.oscar], absent: [ids.paul] }))
    const [away] = await Absence.all()
    assert.deepEqual([away.pupilId, away.startMinute, away.endMinute], [ids.paul, 540, 595])
    const states = () => pick(list(), (pupils) => pupils.map(({ isPresent }: any) => isPresent))
    assert.deepEqual(await states(), [false, true])

    assert.equal(await write({ present: [ids.paul] }), 'E_CHANGED_MEANWHILE')
    const { absences } = await dataOf(school.browser, 'GET', `/api/pupils/${ids.paul}/attendance`)
    assert.equal(absences[0].missed[0].subject.name, 'Permanence')
    const board = await dataOf(school.browser, 'GET', `/api/attendance/days/${MONDAY}`)
    assert.lengthOf(board.absences, 1)

    assert.isNull(await write({ version: 1, present: [ids.oscar, ids.paul] }))
    assert.lengthOf(await Absence.all(), 0)
    assert.isNull(await write({ version: 2, present: [ids.oscar] }))
    assert.deepEqual(await states(), [null, true])
  })

  test('know who is in the library', async ({ client, assert }) => {
    const { ids, list, write } = await openStudy(client)
    assert.isNull(await write({ absent: [ids.paul] }))
    assert.lengthOf(await Absence.all(), 1)
    assert.isNull(await write({ present: [ids.paul] }, LIBRARY))
    assert.lengthOf(await Absence.all(), 0)
    const [paul] = await list()
    assert.isTrue(paul.isElsewhere)
  })

  test('end an absence where the pupil was seen', async ({ client, assert }) => {
    const { ids, write, list, lessonOf, courses, school } = await openStudy(client)
    const sport = await lessonOf(courses.sport.id)
    await finish(school.browser, sport.id, sending([entry(ids.paul, 'absent'), entry(ids.oscar)]))
    assert.deepEqual(await pick(list(), (pupils) => pupils.map(({ isAway }: any) => isAway)), [
      true,
      false,
    ])
    await write({ present: [ids.paul, ids.oscar] })
    const [absence] = await Absence.all()
    assert.isTrue(absence.isOver)
  })

  test('refuse what cannot be true', async ({ client, assert }) => {
    const { ids, write, marc, supervisor, browser, school } = await openStudy(client)
    const { oscar } = ids
    assert.equal(await write({ present: [oscar], absent: [oscar] }), 'E_ATTENDANCE_INVALID')
    assert.equal(await write({ present: [marc.id] }), 'E_PUPIL_NOT_FOUND')
    assert.equal(await write({ present: [oscar] }, `${TEN}/study`), 'E_LESSON_NOT_BEGUN')
    const wrong = `/api/study/${MONDAY}/480/500/study`
    assert.equal(await write({ present: [oscar] }, wrong), 'E_STRUCTURE_NOT_FOUND')

    at('09:20', NEXT_DAY)
    await renewSession(client, browser, supervisor.id)
    await renewSession(client, school.browser, school.person.id)
    assert.equal(await write({ present: [oscar] }), 'E_RIGHT_MISSING')
    assert.equal(await codeOf(browser, 'GET', STUDY), 'E_RIGHT_MISSING')
    assert.isNull(await write({ present: [oscar] }, STUDY, school.browser))
  })

  test('are open to the staff, whatever its levels, but nobody notes their own family', async ({
    client,
    assert,
  }) => {
    const day = await openStudy(client)
    const { ids, write, teacher, martin } = day
    assert.equal(await write({}, STUDY, teacher), 'E_RIGHT_MISSING')
    const { second } = await separateLevels(day)
    const limited = await signInStaff(client, 'school_life', [second.id])
    assert.isNull(await write({ present: [ids.oscar] }, STUDY, limited.browser))

    await StaffRole.create({ personId: martin.id, role: 'supervisor', startsOn: '2026-09-01' })
    const mother = await signInAs(client, martin.id)
    const absent = [ids.oscar, ids.paul]
    assert.isNull(await write({ version: 1, absent }, STUDY, mother))
    const away = await Absence.all()
    assert.deepEqual(
      away.map(({ pupilId }) => pupilId),
      [ids.oscar]
    )
  })
})
