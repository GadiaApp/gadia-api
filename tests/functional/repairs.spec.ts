import type { ApiClient } from '@japa/api-client'
import type { TestContext } from '@japa/runner/core'
import { test } from '@japa/runner'
import config from '@adonisjs/core/services/config'
import testUtils from '@adonisjs/core/services/test_utils'
import type { SolverRepairRequest } from '#contracts/solver'
import Level from '#models/level'
import Lesson from '#models/lesson'
import Occurrence from '#models/occurrence'
import Room from '#models/room'
import Site from '#models/site'
import { startCalculatingSolver } from '#tests/helpers/calculating_solver'
import { goTo, MONDAY, publishDay } from '#tests/helpers/days'
import { signInStaff } from '#tests/helpers/family'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { createDraft, HOUR } from '#tests/helpers/timetables'

const TUESDAY = '2026-10-06'
const SCOPE = 'sameStudents'

/**
 * Puts the only lesson without a place at the given slot of a day
 */
const placeLost =
  (rankOfDay: number, firstSlot: number) =>
  ({ problem, currentTimetable }: SolverRepairRequest) => {
    const placed = new Set(currentTimetable.map(({ sessionId }) => sessionId))
    const [lost] = problem.sessions.filter(({ id }) => !placed.has(id))
    const weekIds = problem.cycle.map(({ id }) => id)
    return [[{ sessionId: lost.id, dayId: problem.days[rankOfDay].id, firstSlot, weekIds }]]
  }

/**
 * Mrs Martin is away on Monday, before the day begins
 */
async function setup(client: ApiClient, cleanup: TestContext['cleanup']) {
  const solver = await startCalculatingSolver()
  cleanup(solver.stop)
  config.set('solver.server', solver.settings)
  goTo('2026-10-05T07:30:00Z')
  const day = await publishDay(client)
  const maths = await day.lessonOf(day.courses.maths.id)
  await day.declare(day.martin.id)
  const ask = (values: object = {}) =>
    dataOf(day.school.browser, 'POST', `/api/days/${MONDAY}/repairs`, {
      lessonIds: [maths.id],
      scope: SCOPE,
      ...values,
    })
  const sent = () =>
    JSON.parse(
      solver.requests.findLast(({ path }) => path === '/v1/repairs')!.text
    ) as SolverRepairRequest
  return { ...day, solver, maths, ask, sent }
}

test.group('Repairs of a week', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  group.each.teardown(() => config.set('solver.server', null))
  onSchoolDay(group)

  test('proposes another time, then moves the lesson once accepted', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { solver, maths, ask, school, readDay } = await setup(client, cleanup)
    const { canRepair } = await readDay()
    assert.isTrue(canRepair)
    solver.state.repair = placeLost(1, 2)
    const { proposals } = await ask()
    const [{ moves, pupilCount }] = proposals
    assert.isAbove(pupilCount, 0)
    assert.containsSubset(moves, [{ day: TUESDAY, startMinute: 610, version: maths.version }])
    assert.equal(moves[0].lesson.id, maths.id)

    const before = await Occurrence.findOrFail(maths.id)
    assert.equal(before.heldOn, MONDAY)
    const body = {
      isUrgent: true,
      moves: moves.map(({ lesson, version, day, startMinute }: any) => ({
        id: lesson.id,
        version,
        day,
        startMinute,
      })),
    }
    assert.isNull(await codeOf(school.browser, 'POST', '/api/occurrences/moves', body))
    const after = await Occurrence.findOrFail(maths.id)
    assert.deepEqual([after.heldOn, after.startMinute, after.isMoved], [TUESDAY, 610, true])
    assert.equal(
      await codeOf(school.browser, 'POST', '/api/occurrences/moves', body),
      'E_CHANGED_MEANWHILE'
    )
  })

  test('says who is away, what is over and what stays', async ({ client, assert, cleanup }) => {
    const { solver, ask, sent } = await setup(client, cleanup)
    goTo('2026-10-05T09:15:00Z')
    solver.state.repair = placeLost(1, 0)
    const english = await Occurrence.query().where({ plannedOn: MONDAY, startMinute: 610 })
    await ask({ lessonIds: english.map(({ id }) => id) })
    const { problem, currentTimetable, pastSlots, settings } = sent()
    assert.deepEqual(settings.scope, SCOPE)
    assert.lengthOf(problem.cycle, 1)
    assert.lengthOf(problem.sessions, 4)
    assert.lengthOf(currentTimetable, 3)
    assert.deepEqual(pastSlots, [{ dayId: problem.days[0].id, slots: [0, 1] }])
    assert.isAbove(problem.locks.length, 1)
  })

  test('closes the hours of an absence', async ({ client, assert, cleanup }) => {
    const { solver, ask, sent } = await setup(client, cleanup)
    solver.state.repair = placeLost(0, 5)
    const { proposals } = await ask()
    assert.isEmpty(proposals)
    const { problem } = sent()
    const [closed] = problem.teachers.filter(({ unavailable }) => unavailable.length > 0)
    assert.deepEqual(closed.unavailable, [{ dayId: problem.days[0].id, slots: [0, 1, 2, 3, 4, 5] }])
  })

  test('closes the hour of a lesson accepted in spite of a conflict', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { solver, ask, sent, lessonOf, courses } = await setup(client, cleanup)
    const site = await Site.create({ name: 'Annexe' })
    const room = await Room.create({ name: 'Gymnase', siteId: site.id })
    for (const { id } of [courses.english, courses.sport]) {
      const lesson = await lessonOf(id)
      await lesson
        .merge({ heldOn: TUESDAY, startMinute: 610, endMinute: 665, isMoved: true })
        .save()
      await lesson.related('rooms').sync([room.id])
    }
    solver.state.repair = placeLost(1, 0)
    await ask()
    const { problem, currentTimetable } = sent()
    assert.lengthOf(currentTimetable, 2)
    const closed = problem.groups.filter(({ unavailable }) => unavailable.length > 0)
    assert.lengthOf(closed, 1)
    assert.deepEqual(closed[0].unavailable, [{ dayId: problem.days[1].id, slots: [2] }])
    assert.isTrue(problem.rooms.every(({ unavailable }) => unavailable.length === 0))
  })

  test('never shows a proposal that would be refused', async ({ client, assert, cleanup }) => {
    const { solver, ask } = await setup(client, cleanup)
    solver.state.repair = placeLost(0, 1)
    const refused = await ask({ scope: 'wholeSchool' })
    solver.state.repair = () => []
    const none = await ask()
    assert.deepEqual([refused.proposals, none.proposals], [[], []])
  })

  test('refuses a lesson that has begun, or that does not exist', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { solver, maths, school } = await setup(client, cleanup)
    const url = `/api/days/${MONDAY}/repairs`
    const body = { lessonIds: [maths.id], scope: SCOPE }
    goTo('2026-10-05T09:15:00Z')
    assert.equal(await codeOf(school.browser, 'POST', url, body), 'E_LESSON_BEGUN')
    const unknown = { ...body, lessonIds: ['0b8f6d0e-3c55-4b0c-9a55-6f2f3a1d0001'] }
    assert.equal(await codeOf(school.browser, 'POST', url, unknown), 'E_LESSON_NOT_FOUND')
    config.set('solver.server', null)
    assert.equal(await codeOf(school.browser, 'POST', url, body), 'E_SOLVER_MISSING')
    assert.isEmpty(solver.requests)
  })

  test('locks the lessons that a limited role cannot change', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { solver, maths, courses, lessonOf, classB, classOfPaul, sent } = await setup(
      client,
      cleanup
    )
    const [second, first] = await Level.createMany([
      { name: '2de', position: 11 },
      { name: '1re', position: 12 },
    ])
    await classB.merge({ levelId: second.id }).save()
    await classOfPaul.merge({ levelId: first.id }).save()
    const { browser } = await signInStaff(client, 'school_life', [second.id])
    const url = `/api/days/${MONDAY}/repairs`
    const body = { lessonIds: [maths.id], scope: 'wholeSchool' }
    solver.state.repair = placeLost(1, 0)
    const { proposals } = await dataOf(browser, 'POST', url, body)
    assert.lengthOf(proposals, 1)
    assert.lengthOf(sent().problem.locks, 2)

    const sport = await lessonOf(courses.sport.id)
    const refused = { ...body, lessonIds: [sport.id] }
    assert.equal(await codeOf(browser, 'POST', url, refused), 'E_LESSON_NOT_FOUND')
    const moves = [{ id: sport.id, version: sport.version, day: TUESDAY, startMinute: 480 }]
    assert.equal(
      await codeOf(browser, 'POST', '/api/occurrences/moves', { isUrgent: true, moves }),
      'E_LESSON_NOT_FOUND'
    )
  })

  test('moves several lessons, all of them or none', async ({ client, assert, cleanup }) => {
    const { maths, courses, lessonOf, school } = await setup(client, cleanup)
    const english = await lessonOf(courses.english.id)
    const move = (moves: object[]) =>
      codeOf(school.browser, 'POST', '/api/occurrences/moves', { isUrgent: true, moves })
    const place = (lesson: Occurrence, day: string, startMinute: number) => ({
      id: lesson.id,
      version: lesson.version,
      day,
      startMinute,
    })
    assert.equal(
      await move([place(maths, TUESDAY, 480), place(english, TUESDAY, 480)]),
      'E_LESSON_CLASH'
    )
    const still = await Occurrence.findOrFail(maths.id)
    assert.deepEqual([still.heldOn, still.version], [MONDAY, maths.version])

    assert.isNull(await move([place(maths, TUESDAY, 540), place(english, MONDAY, 480)]))
    const moved = await Occurrence.findOrFail(english.id)
    assert.deepEqual([moved.heldOn, moved.startMinute], [MONDAY, 480])
  })
})

test.group('Repairs of a draft', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  group.each.teardown(() => config.set('solver.server', null))
  onSchoolDay(group)

  test('proposes moves that the draft accepts as they are', async ({ client, assert, cleanup }) => {
    const solver = await startCalculatingSolver()
    cleanup(solver.stop)
    config.set('solver.server', solver.settings)
    const { browser, url, split } = await createDraft(client)
    await split([HOUR])
    solver.state.repair = placeLost(2, 1)
    const { proposals } = await dataOf(browser, 'POST', `${url}/repairs`, { scope: SCOPE })
    const [{ moves, issues }] = proposals
    assert.deepEqual(issues, { conflict: 0, required: 0, wished: 0 })
    assert.isNull(await codeOf(browser, 'POST', `${url}/moves`, { moves }))
    const { weekday, startMinute } = await Lesson.firstOrFail()
    assert.deepEqual([weekday, startMinute], [3, 540])
  })
})
