import type { ApiClient } from '@japa/api-client'
import type { TestContext } from '@japa/runner/core'
import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import config from '@adonisjs/core/services/config'
import testUtils from '@adonisjs/core/services/test_utils'
import Calculation from '#models/calculation'
import Enrolment from '#models/enrolment'
import Lesson from '#models/lesson'
import RoomType from '#models/room_type'
import Teaching from '#models/teaching'
import Timetable from '#models/timetable'
import CalculationFollower from '#services/solver/calculation_follower'
import { purgeCalculations } from '#services/solver/calculations'
import { PREFERENCES } from '#services/solver/preferences'
import { placeInTurn, startCalculatingSolver } from '#tests/helpers/calculating_solver'
import { createRoom } from '#tests/helpers/days'
import { PROTECTING } from '#tests/helpers/fake_solver'
import { signInStaff } from '#tests/helpers/family'
import { listJobs, runJobs } from '#tests/helpers/jobs'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { createDraft, HOUR, placeLesson, SLOTS } from '#tests/helpers/timetables'

const LEVELS = Object.fromEntries(PREFERENCES.map((code) => [code, 2]))
const INPUT = { maxSeconds: 60, levels: LEVELS, keeps: 'locked' }

/**
 * Asks for news once, as the job does
 */
async function follow(id: string, now = DateTime.now()) {
  const { turn } = await Calculation.findOrFail(id)
  await new CalculationFollower(now).run(id, turn)
  return Calculation.findOrFail(id)
}

/**
 * A draft of three lessons, without a place, and a solver that answers
 */
async function setup(client: ApiClient, cleanup: TestContext['cleanup'], count = 3) {
  const solver = await startCalculatingSolver()
  cleanup(solver.stop)
  config.set('solver.server', solver.settings)
  const draft = await createDraft(client)
  await draft.split([{ ...HOUR, count }])
  const url = `${draft.url}/calculations`
  const launch = async () => {
    const { id } = await dataOf(draft.browser, 'POST', url, INPUT)
    return id as string
  }
  const finish = async () => {
    const id = await launch()
    await follow(id)
    solver.state.status = 'finished'
    await follow(id)
    return id
  }
  return { ...draft, solver, launch, finish, calculationsUrl: url }
}

test.group('Calculations', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  group.each.teardown(() => config.set('solver.server', null))
  onSchoolDay(group)

  test('sends the draft, follows it and keeps the timetable', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { solver, browser, url, launch } = await setup(client, cleanup)
    const id = await launch()
    assert.deepEqual(solver.calls(), ['GET capabilities'])

    const running = await follow(id)
    assert.deepEqual([running.state, running.turn], ['running', 1])
    const sent = solver.calculations.get(id)!
    assert.deepEqual(sent.settings.maxSeconds, 60)
    assert.deepEqual(sent.preferences.weights, { profile_gaps: 10, previous_changes: 4 })

    await follow(id)
    const news = await dataOf(browser, 'GET', `${url}/calculation`)
    assert.containsSubset(news, { id, state: 'running', stage: 'placing', unplacedCount: 3 })

    solver.state.status = 'finished'
    const over = await follow(id)
    assert.deepEqual([over.state, over.outcome, over.unplacedCount], ['finished', 'complete', 0])
    assert.isNull(over.request)
    assert.isNull(over.names)
    assert.isNotNull(over.endedAt)
    assert.isFalse(solver.calculations.has(id))
  })

  test('goes to its end with the work that waits', async ({ client, assert, cleanup }) => {
    const { solver, launch } = await setup(client, cleanup)
    solver.state.status = 'finished'
    const id = await launch()
    assert.isEmpty(await runJobs())
    const { state } = await Calculation.findOrFail(id)
    assert.equal(state, 'finished')
  })

  test('says that it failed when Gadia itself fails', async ({ client, assert, cleanup }) => {
    const { solver, launch, browser, calculationsUrl } = await setup(client, cleanup)
    const id = await launch()
    await new CalculationFollower().giveUp(id)
    const { state, failure } = await Calculation.findOrFail(id)
    assert.deepEqual([state, failure], ['failed', 'UNEXPECTED'])
    assert.include(solver.calls(), 'DELETE calculations')
    assert.isNull(await codeOf(browser, 'POST', calculationsUrl, INPUT))
  })

  test('plans the next news in a few seconds, once', async ({ client, assert, cleanup }) => {
    const { launch } = await setup(client, cleanup)
    const id = await launch()
    await follow(id)
    await new CalculationFollower().run(id, 0)
    const jobs = await listJobs()
    const turns = jobs.map(({ payload }) => payload.turn)
    assert.deepEqual(turns.toSorted(), [0, 1])
    const next = jobs.find(({ payload }) => payload.turn === 1)!
    assert.closeTo(next.startsAt - Date.now(), 3000, 1500)
  })

  test('keeps every placed lesson when somebody asks for it', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { solver, browser, calculationsUrl, list } = await setup(client, cleanup)
    const [first] = await list()
    const lesson = await placeLesson(first.id, 540, 595)
    await lesson.merge({ isLocked: false }).save()
    const locksOf = async (keeps: string) => {
      const { id } = await dataOf(browser, 'POST', calculationsUrl, { ...INPUT, keeps })
      await follow(id)
      const { length } = solver.calculations.get(id)!.problem.locks
      assert.isNull(await codeOf(browser, 'DELETE', `/api/calculations/${id}`))
      return length
    }
    assert.equal(await locksOf('locked'), 0)
    assert.equal(await locksOf('placed'), 1)
    const { isLocked } = await Lesson.findOrFail(first.id)
    assert.isFalse(isLocked)
  })

  test('tells who started it and when the best timetables came', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { solver, browser, url, launch, manager } = await setup(client, cleanup)
    const id = await launch()
    await follow(id)
    for (const count of [3, 3, 2]) {
      solver.state.unplacedCount = count
      await follow(id)
    }
    const { author, bests } = await dataOf(browser, 'GET', `${url}/calculation`)
    assert.equal(author.id, manager.id)
    assert.deepEqual(
      bests.map((best: any) => best.unplacedCount),
      [3, 2]
    )
    const { busy } = await dataOf(browser, 'GET', '/api/solver')
    assert.equal(busy.author.id, manager.id)
    assert.equal(busy.maxSeconds, 60)
  })

  test('accepts one calculation at a time', async ({ client, assert, cleanup }) => {
    const { browser, calculationsUrl, launch } = await setup(client, cleanup)
    await launch()
    assert.equal(await codeOf(browser, 'POST', calculationsUrl, INPUT), 'E_CALCULATION_OPEN')
    const { isSet, problem, mostSeconds, busy } = await dataOf(browser, 'GET', '/api/solver')
    assert.deepEqual([isSet, problem, mostSeconds], [true, null, 600])
    assert.isNotNull(busy)
  })

  test('sets the chosen families aside, for this calculation only', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { solver, browser, calculationsUrl, url, year } = await setup(client, cleanup)
    const rules = () => dataOf(browser, 'GET', `${year}/rules`)
    const { version } = await rules()
    const lunch = { startMinute: 700, endMinute: 800, freeMinutes: 45, isRequired: true }
    await dataOf(browser, 'PUT', `${year}/rules/places`, { version, lunch, travels: [] })
    const body = { ...INPUT, relaxed: ['lunch'] }
    const { id } = await dataOf(browser, 'POST', calculationsUrl, body)
    await follow(id)
    assert.isUndefined(solver.calculations.get(id)!.problem.limits.lunch)
    const { relaxed, leftOut } = await dataOf(browser, 'GET', `${url}/calculation`)
    assert.deepEqual(relaxed, ['lunch'])
    assert.deepInclude(leftOut, { code: 'wished_lunch', count: 1 })
    const kept = await rules()
    assert.isTrue(kept.lunch.isRequired)
  })

  test('improves the draft for the protected people', async ({ client, assert, cleanup }) => {
    const { solver, browser, calculationsUrl, url } = await setup(client, cleanup)
    solver.state.capabilities = PROTECTING
    const { canProtect } = await dataOf(browser, 'GET', '/api/solver')
    assert.isTrue(canProtect)
    const body = { ...INPUT, protects: ['pupils'] }
    const { id } = await dataOf(browser, 'POST', calculationsUrl, body)
    await follow(id)
    assert.deepEqual(solver.calculations.get(id)!.protected, ['students'])
    const { protects } = await dataOf(browser, 'GET', `${url}/calculation`)
    assert.deepEqual(protects, ['pupils'])
  })

  test('never asks a solver that is too old to protect somebody', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { browser, calculationsUrl } = await setup(client, cleanup)
    const { canProtect } = await dataOf(browser, 'GET', '/api/solver')
    assert.isFalse(canProtect)
    const body = { ...INPUT, protects: ['pupils'] }
    assert.equal(await codeOf(browser, 'POST', calculationsUrl, body), 'E_CALCULATION_BLOCKED')
  })

  test('rooms that are too small stay known once their size is set aside', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { solver, browser, calculationsUrl } = await setup(client, cleanup)
    const type = await RoomType.create({ name: 'Laboratoire' })
    const room = await createRoom('Labo 1')
    await room.merge({ capacity: 1 }).save()
    await room.related('types').attach([type.id])
    await Lesson.query().update({ roomTypeId: type.id })
    const body = { ...INPUT, relaxed: ['room_size'] }
    const { id } = await dataOf(browser, 'POST', calculationsUrl, body)
    await follow(id)
    const { problem } = solver.calculations.get(id)!
    assert.lengthOf(problem.rooms, 1)
    assert.isAbove(problem.rooms[0].capacity, 1000)
    assert.isTrue(problem.sessions.every(({ roomTypeId }: any) => roomTypeId))
  })

  test('tells what an older solver cannot respect', async ({ client, assert, cleanup }) => {
    const { solver, browser, calculationsUrl, year } = await setup(client, cleanup)
    const { knowsRecess, ignored } = await dataOf(browser, 'GET', '/api/solver')
    assert.isFalse(knowsRecess)
    assert.include(ignored, 'roomChanges')
    assert.notInclude(ignored, 'pupilGaps')

    const slots = SLOTS.map((slot) => ({ ...slot, hasRecessAfter: slot.startMinute === 540 }))
    await dataOf(browser, 'PUT', `${year}/slots`, { version: 2, slots })
    const { version } = await dataOf(browser, 'GET', `${year}/rules`)
    const rule = { version, protectsRecess: true, exemptsLongLessons: true }
    await dataOf(browser, 'PUT', `${year}/rules/recess`, rule)
    const { id } = await dataOf(browser, 'POST', calculationsUrl, INPUT)
    const { leftOut } = await follow(id)
    assert.notInclude(JSON.stringify(solver.calculations.get(id)), 'ecess')
    assert.deepInclude(leftOut, { code: 'recess', count: 1 })
  })

  test('sends nothing while something is missing', async ({ client, assert, cleanup }) => {
    const { solver, browser, calculationsUrl } = await setup(client, cleanup)
    await Lesson.query().delete()
    assert.equal(await codeOf(browser, 'POST', calculationsUrl, INPUT), 'E_CALCULATION_BLOCKED')
    assert.deepEqual(solver.calls(), ['GET capabilities'])
    assert.isEmpty(await listJobs())
  })

  test('counts who is there today, in a draft that has already started', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { solver, launch, id: timetableId } = await setup(client, cleanup)
    const sizesSent = async () => {
      const id = await launch()
      await follow(id)
      const { groups, profiles } = solver.calculations.get(id)!.problem
      await Calculation.query().delete()
      return { groups: groups.length, sizes: profiles.map(({ size }: { size: number }) => size) }
    }
    const usual = await sizesSent()
    await Enrolment.query().update({ startsOn: '2026-10-01' })
    await Teaching.query().update({ startsOn: '2026-10-01' })
    assert.deepEqual(await sizesSent(), usual)

    await Timetable.query().where({ id: timetableId }).update({ startsOn: '2027-01-04' })
    await Enrolment.query().update({ startsOn: '2027-01-04' })
    await Teaching.query().update({ startsOn: '2027-01-04' })
    assert.deepEqual(await sizesSent(), usual)
  })

  test('sends the same request again after a failure of the network', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { solver, launch } = await setup(client, cleanup)
    const id = await launch()
    const now = DateTime.now()
    solver.state.isDown = true
    const silent = await follow(id, now)
    assert.deepEqual([silent.state, silent.silentSince !== null], ['waiting', true])
    await follow(id, now.plus({ minutes: 20 }))
    const jobs = await listJobs()
    const latest = Math.max(...jobs.map(({ startsAt }) => startsAt))
    assert.closeTo(latest - Date.now(), 60_000, 2000)

    solver.state.isDown = false
    const back = await follow(id, now.plus({ minutes: 21 }))
    assert.deepEqual([back.state, back.silentSince], ['running', null])
  })

  test('gives up after half an hour of silence', async ({ client, assert, cleanup }) => {
    const { solver, launch, browser, calculationsUrl } = await setup(client, cleanup)
    const id = await launch()
    const now = DateTime.now()
    solver.state.isDown = true
    await follow(id, now)
    const { state, failure, request } = await follow(id, now.plus({ minutes: 31 }))
    assert.deepEqual([state, failure, request], ['failed', 'UNREACHABLE', null])
    solver.state.isDown = false
    assert.isNull(await codeOf(browser, 'POST', calculationsUrl, INPUT))
  })

  test('starts again when the solver has forgotten', async ({ client, assert, cleanup }) => {
    const { solver, launch } = await setup(client, cleanup)
    const id = await launch()
    await follow(id)
    const first = solver.requests.findLast(({ method }) => method === 'POST')!.text
    solver.calculations.clear()
    const waiting = await follow(id)
    assert.equal(waiting.state, 'waiting')
    const running = await follow(id)
    assert.equal(running.state, 'running')
    assert.equal(solver.requests.findLast(({ method }) => method === 'POST')!.text, first)
  })

  test('stops at once: {code}')
    .with([
      { code: 'unauthorized', status: 401, failure: 'KEY_REFUSED' },
      { code: 'invalid_request', status: 422, failure: 'REFUSED' },
    ])
    .run(async ({ client, assert, cleanup }, { code, status, failure }) => {
      const { solver, launch } = await setup(client, cleanup)
      const id = await launch()
      solver.state.refusal = { code, status }
      const over = await follow(id)
      assert.deepEqual([over.state, over.failure], ['failed', failure])
    })

  test('does not start again a calculation that failed', async ({ client, assert, cleanup }) => {
    const { solver, launch } = await setup(client, cleanup)
    const id = await launch()
    await follow(id)
    solver.state.status = 'failed'
    const over = await follow(id)
    assert.deepEqual([over.state, over.failure], ['failed', 'SOLVER_FAILED'])
  })

  test('keeps the best timetable when somebody stops', async ({ client, assert, cleanup }) => {
    const { solver, launch, browser } = await setup(client, cleanup)
    solver.state.result = (request) => ({
      outcome: 'undecided',
      placements: placeInTurn(request).slice(0, 2),
      explanations: [],
    })
    const id = await launch()
    await follow(id)
    assert.isNull(await codeOf(browser, 'POST', `/api/calculations/${id}/stop`))
    const { state, outcome, unplacedCount } = await follow(id)
    assert.deepEqual([state, outcome, unplacedCount], ['finished', 'undecided', 1])
    assert.equal(
      await codeOf(browser, 'POST', `/api/calculations/${id}/stop`),
      'E_CALCULATION_CLOSED'
    )
  })

  test('ends when somebody stops before it was sent', async ({ client, assert, cleanup }) => {
    const { launch, browser, solver } = await setup(client, cleanup)
    const id = await launch()
    await codeOf(browser, 'POST', `/api/calculations/${id}/stop`)
    const { state, failure } = await follow(id)
    assert.deepEqual([state, failure], ['failed', 'INTERRUPTED'])
    assert.isEmpty(solver.requests.filter(({ path }) => path === '/v1/calculations'))
  })

  test('refuses a timetable with {$self}')
    .with(['two lessons at once', 'a lesson twice', 'an unknown lesson', 'a hole called complete'])
    .run(async ({ client, assert, cleanup }, mistake) => {
      const { solver, finish } = await setup(client, cleanup)
      solver.state.result = (request) => {
        const [first, second, third] = placeInTurn(request)
        const placements = {
          'two lessons at once': [first, { ...second, firstSlot: first.firstSlot }, third],
          'a lesson twice': [first, second, { ...third, sessionId: first.sessionId }],
          'an unknown lesson': [first, second, { ...third, sessionId: third.dayId }],
          'a hole called complete': [first, second],
        }[mistake]
        return { outcome: 'complete', placements, explanations: [] }
      }
      const id = await finish()
      const { state, failure, places } = await Calculation.findOrFail(id)
      assert.deepEqual([state, failure, places], ['failed', 'INVALID_GRID', null])
    })

  test('compares the timetable found with the draft', async ({ client, assert, cleanup }) => {
    const { browser, finish, list, split } = await setup(client, cleanup)
    const id = await finish()
    const url = `/api/calculations/${id}/result`
    const result = await dataOf(browser, 'GET', url)
    assert.containsSubset(result, {
      calculation: { outcome: 'complete', canBeAccepted: true },
      before: { placedCount: 0, teacherDays: 0 },
      after: { placedCount: 3, teacherDays: 1, teacherGaps: 0 },
      movedCount: 3,
      crowdedLessonIds: [],
      changes: { addedCount: 0, removedCount: 0, changedCount: 0, hasOtherChanges: false },
    })
    assert.lengthOf(result.lessons, 3)

    const [removed, changed] = await list()
    await Lesson.query().where({ id: removed.id }).delete()
    await Lesson.query().where({ id: changed.id }).update({ slotCount: 2 })
    await split([HOUR])
    const { changes } = await dataOf(browser, 'GET', url)
    assert.deepEqual(changes, {
      addedCount: 1,
      removedCount: 1,
      changedCount: 1,
      hasOtherChanges: false,
    })
  })

  test('compares the week of each class and each teacher', async ({ client, assert, cleanup }) => {
    const { browser, finish, list } = await setup(client, cleanup)
    const [first, second] = await list()
    await placeLesson(first.id, 540, 595)
    await placeLesson(second.id, 870, 925)
    const id = await finish()
    const result = await dataOf(browser, 'GET', `/api/calculations/${id}/result`)
    for (const [owner] of [result.classes, result.teachers]) {
      assert.deepEqual(owner.before, { gaps: result.before.teacherGaps, days: 1 })
      assert.deepEqual(owner.after, { gaps: result.after.teacherGaps, days: 1 })
      assert.equal(owner.movedCount, result.movedCount)
    }
    assert.lengthOf(result.classes, 1)
    assert.lengthOf(result.teachers, 1)
    assert.isAbove(result.before.teacherGaps, 0)
  })

  test('makes a new draft, and leaves the first one alone', async ({ client, assert, cleanup }) => {
    const { id: draftId, browser, finish, list, read } = await setup(client, cleanup)
    const [locked] = await list()
    await placeLesson(locked.id, 870, 925)
    const calculationId = await finish()
    const before = await list()
    const url = `/api/calculations/${calculationId}`
    const { id } = await dataOf(browser, 'POST', `${url}/accept`, { name: 'Calculé' })

    assert.deepEqual(await list(), before)
    const { lessons } = await read(id)
    assert.lengthOf(lessons, 3)
    const copies = await Lesson.query().where({ timetableId: id })
    assert.isTrue(copies.every(({ weekday }) => weekday === 1))
    const kept = copies.find(({ originId }) => originId === locked.id)!
    assert.deepEqual([kept.startMinute, kept.isLocked], [870, true])
    const timetable = await Timetable.findOrFail(id)
    assert.deepEqual([timetable.calculationId, timetable.name], [calculationId, 'Calculé'])
    assert.notEqual(id, draftId)

    assert.equal(
      await codeOf(browser, 'POST', `${url}/accept`, { name: 'Encore' }),
      'E_CALCULATION_CLOSED'
    )
    assert.equal(await Timetable.query().where({ name: 'Encore' }).first(), null)
  })

  test('leaves the lessons added since then without a place', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { browser, finish, split } = await setup(client, cleanup)
    const calculationId = await finish()
    await split([HOUR])
    const url = `/api/calculations/${calculationId}/accept`
    const { id } = await dataOf(browser, 'POST', url, { name: 'Calculé' })
    const lessons = await Lesson.query().where({ timetableId: id })
    assert.lengthOf(
      lessons.filter(({ weekday }) => weekday === null),
      1
    )
  })

  test('forgets a calculation, even under way', async ({ client, assert, cleanup }) => {
    const { solver, launch, browser } = await setup(client, cleanup)
    const id = await launch()
    await follow(id)
    assert.isNull(await codeOf(browser, 'DELETE', `/api/calculations/${id}`))
    await new CalculationFollower().run(id, 1)
    assert.isFalse(solver.calculations.has(id))
    assert.equal(
      await codeOf(browser, 'GET', `/api/calculations/${id}/result`),
      'E_STRUCTURE_NOT_FOUND'
    )
  })

  test('erases an answer after a month, and keeps the draft made from it', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { browser, finish } = await setup(client, cleanup)
    const calculationId = await finish()
    const url = `/api/calculations/${calculationId}/accept`
    const { id } = await dataOf(browser, 'POST', url, { name: 'Calculé' })
    assert.equal(await purgeCalculations(DateTime.now().plus({ days: 29 })), 0)
    assert.equal(await purgeCalculations(DateTime.now().plus({ days: 31 })), 1)
    const { calculationId: origin } = await Timetable.findOrFail(id)
    assert.isNull(origin)
  })

  test('remembers what the school prefers', async ({ client, assert, cleanup }) => {
    const { solver, browser, calculationsUrl } = await setup(client, cleanup)
    const levels = { ...LEVELS, pupilGaps: 4, previousChanges: 0 }
    const { id } = await dataOf(browser, 'POST', calculationsUrl, { ...INPUT, levels })
    await follow(id)
    assert.deepEqual(solver.calculations.get(id)!.preferences.weights, {
      profile_gaps: 40,
      previous_changes: 0,
    })
    const saved = await dataOf(browser, 'GET', '/api/solver')
    assert.deepEqual(saved.levels, levels)
  })

  test('names the lessons whose room is too small', async ({ client, assert, cleanup }) => {
    const { solver, browser, finish, classB, list } = await setup(client, cleanup)
    const pupils = await Enrolment.query().where({ groupId: classB.id })
    assert.isAbove(pupils.length, 0)
    const room = await createRoom('C203')
    const type = await RoomType.create({ name: 'Salle ordinaire' })
    await room.merge({ capacity: pupils.length }).save()
    await room.related('types').attach([type.id])
    const [lesson] = await list()
    await Lesson.query().whereNot({ id: lesson.id }).update({ needsRoom: false })
    await Lesson.query().where({ id: lesson.id }).update({ roomTypeId: type.id })
    solver.state.result = (request) => ({
      outcome: 'complete',
      placements: placeInTurn(request).map((place, index) => {
        const { roomTypeId } = request.problem.sessions[index]
        return roomTypeId ? { ...place, roomId: request.problem.rooms[0].id } : place
      }),
      explanations: [],
    })
    const id = await finish()
    const url = `/api/calculations/${id}/result`
    const { crowdedLessonIds, lessons } = await dataOf(browser, 'GET', url)
    assert.isEmpty(crowdedLessonIds)
    assert.deepEqual(lessons.find((one: any) => one.id === lesson.id).roomIds, [room.id])

    await room.merge({ capacity: pupils.length - 1 }).save()
    const after = await dataOf(browser, 'GET', url)
    assert.deepEqual(after.crowdedLessonIds, [lesson.id])
    assert.isTrue(after.changes.hasOtherChanges)
  })

  test('is refused without the right', async ({ client, assert, cleanup }) => {
    const { finish, calculationsUrl } = await setup(client, cleanup)
    const id = await finish()
    const { browser } = await signInStaff(client, 'school_life')
    for (const [method, url] of [
      ['GET', '/api/solver'],
      ['POST', calculationsUrl],
      ['GET', `/api/calculations/${id}/result`],
      ['POST', `/api/calculations/${id}/accept`],
      ['DELETE', `/api/calculations/${id}`],
    ])
      assert.equal(await codeOf(browser, method as 'GET', url), 'E_RIGHT_MISSING')
  })
})
