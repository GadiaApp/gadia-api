import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import { addGuardian, signInStaff } from '#tests/helpers/family'
import { addGroup } from '#tests/helpers/days'
import { lendRights } from '#tests/helpers/loans'
import { listAccesses } from '#tests/helpers/logs'
import { codeOf, dataOf } from '#tests/helpers/requests'
import {
  at,
  entry,
  finish,
  openRollCall,
  refusalOf,
  sending,
  separateLevels,
  type RollCallDay,
} from '#tests/helpers/roll_calls'
import { onSchoolDay } from '#tests/helpers/school_day'
import { renewSession, signInAs } from '#tests/helpers/signed_in'
import type { TestBrowser } from '#tests/helpers/browser'

const urlOf = ({ id }: { id: string }) => `/api/occurrences/${id}/roll-call`
const NOTHING = 'E_LESSON_NOT_FOUND'

const one = (pupilId: string, state = 'absent') => {
  const { pupilId: _pupil, ...values } = entry(pupilId, state)
  const { pupils: _pupils, ...rest } = sending([])
  return { ...rest, ...values }
}

async function tryAll(day: RollCallDay, browser: TestBrowser) {
  return [
    await codeOf(browser, 'GET', urlOf(day.maths)),
    await refusalOf(browser, day.maths.id, sending([entry(day.lea.id)])),
    await codeOf(browser, 'PUT', `${urlOf(day.maths)}/pupils/${day.lea.id}`, one(day.lea.id)),
  ]
}

test.group('Roll calls | rights', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('are closed to the pupils, the parents and the administrator', async ({
    client,
    assert,
  }) => {
    const day = await openRollCall(client)
    const refused = Array(3).fill('E_RIGHT_MISSING')
    const { browser: admin } = await signInStaff(client, 'admin')
    const { browser: supervisor } = await signInStaff(client, 'supervisor')
    assert.deepEqual(await tryAll(day, admin), refused)
    assert.deepEqual(await tryAll(day, supervisor), refused)
    for (const { id } of [day.lea, day.remi])
      assert.deepEqual(await tryAll(day, await signInAs(client, id)), refused)
  })

  test('are closed to the teacher of another lesson of the class', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const zoe = await signInAs(client, day.zoe.id)
    assert.deepEqual(await tryAll(day, zoe), [NOTHING, NOTHING, NOTHING])
    const accesses = await listAccesses()
    const refused = accesses.filter(({ isRefused }) => isRefused)
    assert.lengthOf(refused, 3)
    assert.deepInclude(refused[0], { personId: day.zoe.id, targetId: day.maths.id })
  })

  test('do not open the lessons of another day to their teacher', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const next = await day.lessonOf(day.courses.maths.id, '2026-10-12')
    assert.equal(await codeOf(day.teacher, 'GET', urlOf(next)), NOTHING)
    const body = sending([entry(day.lea.id)])
    assert.equal(await refusalOf(day.teacher, next.id, body), NOTHING)
    assert.equal(await refusalOf(day.browser, next.id, body), 'E_LESSON_NOT_BEGUN')
  })

  test('keep the history for the school life and the management', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const changes = `${urlOf(day.maths)}/changes`
    assert.equal(await codeOf(day.teacher, 'GET', changes), 'E_RIGHT_MISSING')
    assert.isNull(await codeOf(day.browser, 'GET', changes))
  })

  test('do not open the history of one’s own lesson with a right lent for other levels', async ({
    client,
    assert,
  }) => {
    const day = await openRollCall(client)
    const { first } = await separateLevels(day)
    const { person } = await signInStaff(client, 'school_life', [first.id])
    await lendRights(person.id, day.martin.id, 'attendance.correct')
    await renewSession(client, day.teacher, day.martin.id)
    const changes = `${urlOf(day.maths)}/changes`
    assert.equal(await codeOf(day.teacher, 'GET', changes), NOTHING)
  })

  test('close a cancelled lesson to its substitute', async ({ client, assert }) => {
    const day = await openRollCall(client, '07:30')
    const sport = await day.lessonOf(day.courses.sport.id)
    assert.isNull(await day.act('PUT', sport, 'cancellation'))
    const choice = { teacherId: day.ali.id, absentId: day.martin.id }
    assert.isNull(await day.act('PUT', day.maths, 'substitute', choice))
    const ali = await signInAs(client, day.ali.id)
    assert.isNull(await codeOf(ali, 'GET', urlOf(day.maths)))
    assert.isNull(await day.act('PUT', day.maths, 'cancellation'))
    assert.equal(await codeOf(ali, 'GET', urlOf(day.maths)), NOTHING)
  })

  test('leave a line when a sending is refused for its reach', async ({ client, assert }) => {
    const day = await openRollCall(client, '10:15')
    const { second } = await separateLevels(day)
    const { browser, person } = await signInStaff(client, 'school_life', [second.id])
    const spanish = await day.lessonOf(day.courses.spanish.id)
    const body = sending([entry(day.lea.id)])
    assert.equal(await refusalOf(browser, spanish.id, body), 'E_ROLL_CALL_PARTIAL')
    const accesses = await listAccesses()
    assert.deepInclude(accesses.at(-1), {
      personId: person.id,
      targetId: spanish.id,
      isRefused: true,
    })
  })

  test('go to a substitute for this lesson, on this day only', async ({ client, assert }) => {
    const day = await openRollCall(client, '07:30')
    const ali = await signInAs(client, day.ali.id)
    assert.equal(await codeOf(ali, 'GET', urlOf(day.maths)), NOTHING)
    const free = await day.lessonOf(day.courses.sport.id)
    assert.isNull(await day.act('PUT', free, 'cancellation'))
    const choice = { teacherId: day.ali.id, absentId: day.martin.id }
    assert.isNull(await day.act('PUT', day.maths, 'substitute', choice))
    at('08:10')
    const pupils = [entry(day.lea.id), entry(day.pupilOfMartin.id, 'absent')]
    await finish(ali, day.maths.id, sending(pupils))
    assert.equal(await codeOf(day.teacher, 'GET', urlOf(day.maths)), NOTHING)
    const english = await day.lessonOf(day.courses.english.id)
    assert.equal(await codeOf(ali, 'GET', urlOf(english)), NOTHING)

    at('08:10', '2026-10-06')
    const later = await signInAs(client, day.ali.id)
    assert.equal(await codeOf(later, 'GET', urlOf(day.maths)), NOTHING)
  })

  test('never open a pupil who does not follow the course', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const support = await addGroup(day.yearId, 'Soutien', [day.lea.id, day.classmateOfPaul.id])
    await day.maths.related('groups').sync({ [support.id]: { school_year_id: day.yearId } })
    assert.deepEqual(await day.statesOf(), { Léa: null })
  })

  test('show to a school life limited to levels its own pupils only', async ({
    client,
    assert,
  }) => {
    const day = await openRollCall(client, '10:15')
    const { second } = await separateLevels(day)
    const { browser } = await signInStaff(client, 'school_life', [second.id])
    const spanish = await day.lessonOf(day.courses.spanish.id)
    const sport = await day.lessonOf(day.courses.sport.id)
    assert.deepEqual(await day.statesOf(browser, spanish.id), { Léa: null, Nina: null })
    assert.equal(await codeOf(browser, 'GET', urlOf(sport)), NOTHING)

    const body = sending([entry(day.lea.id), entry(day.pupilOfMartin.id)])
    assert.equal(await refusalOf(browser, spanish.id, body), 'E_ROLL_CALL_PARTIAL')
    const paul = `${urlOf(spanish)}/pupils/${day.paul.id}`
    assert.equal(await codeOf(browser, 'PUT', paul, one(day.paul.id)), 'E_PUPIL_NOT_FOUND')
    const lea = `${urlOf(spanish)}/pupils/${day.lea.id}`
    assert.isNull(await codeOf(browser, 'PUT', lea, one(day.lea.id)))
    assert.deepEqual(await day.statesOf(browser, spanish.id), { Léa: 'absent', Nina: null })

    await dataOf(day.browser, 'PUT', `${urlOf(spanish)}/pupils/${day.paul.id}`, one(day.paul.id))
    const { changes } = await dataOf(browser, 'GET', `${urlOf(spanish)}/changes`)
    assert.deepEqual(
      changes.map(({ pupilId }: any) => pupilId),
      [day.lea.id]
    )
  })

  test('leave one’s own family to a colleague, but in one’s own lesson', async ({
    client,
    assert,
  }) => {
    const day = await openRollCall(client)
    const { browser, person } = await signInStaff(client, 'school_life')
    await addGuardian(person, day.lea, 'none')
    const pupils = [entry(day.lea.id), entry(day.pupilOfMartin.id)]
    const lea = `${urlOf(day.maths)}/pupils/${day.lea.id}`
    assert.equal(await codeOf(browser, 'PUT', lea, one(day.lea.id)), 'E_OWN_FAMILY')
    const { ignored } = await finish(browser, day.maths.id, sending(pupils))
    assert.deepEqual(ignored, [day.lea.id])
    assert.deepEqual(await day.statesOf(), { Léa: null, Nina: 'present' })

    await finish(day.teacher, day.maths.id, sending([entry(day.lea.id, 'absent')]))
    assert.deepEqual(await day.statesOf(), { Léa: 'absent', Nina: 'present' })
  })

  test('can be lent, without the family of who borrows them', async ({ client, assert }) => {
    const day = await openRollCall(client)
    await addGuardian(day.zoe, day.lea, 'none')
    await lendRights(day.martin.id, day.zoe.id, 'attendance.call')
    const zoe = await signInAs(client, day.zoe.id)
    const { lessons } = await dataOf(zoe, 'GET', '/api/roll-calls/today')
    assert.lengthOf(lessons, 2)
    const pupils = [entry(day.lea.id), entry(day.pupilOfMartin.id)]
    const { ignored } = await finish(zoe, day.maths.id, sending(pupils))
    assert.deepEqual(ignored, [day.lea.id])
    const accesses = await listAccesses()
    const line = accesses.at(-1)
    assert.deepInclude(line, {
      personId: day.zoe.id,
      lentBy: day.martin.id,
      action: 'attendance.call',
      targetKind: 'lesson',
      targetId: day.maths.id,
    })
  })
})
