import { test } from '@japa/runner'
import config from '@adonisjs/core/services/config'
import testUtils from '@adonisjs/core/services/test_utils'
import type { SolverCheckRequest } from '#contracts/solver'
import { SolverKeyRefused } from '#exceptions/solver_exceptions'
import HttpExceptionHandler from '#exceptions/handler'
import Group from '#models/group'
import Room from '#models/room'
import SchoolYear from '#models/school_year'
import Timetable from '#models/timetable'
import { saveDemoSchool } from '#services/demo_school/save'
import { prepareDraft } from '#services/solver/draft_check'
import {
  answerJson,
  CAPABILITIES,
  FAKE_SOLVER_KEY,
  PROTECTING,
  startFakeSolver,
} from '#tests/helpers/fake_solver'
import type { SolverAnswer } from '#tests/helpers/fake_solver'
import { signInStaff } from '#tests/helpers/family'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { createDraft, HOUR } from '#tests/helpers/timetables'

const WORDS = [
  ...['everyWeek', 'oneWeek'],
  ...['hours', 'uncut', 'room_hours', 'seats', 'limits', 'lunch', 'relation', 'day_limit'],
  ...['different_half_days', 'different_days', 'two_days_apart', 'same_day'],
  ...['ordered', 'not_consecutive', 'same_start', 'consecutive'],
]
const NAME = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/**
 * Every text of a request, wherever it is
 */
const textsOf = (value: unknown): string[] =>
  typeof value === 'string'
    ? [value]
    : value && typeof value === 'object'
      ? Object.values(value).flatMap(textsOf)
      : []

function useSolver(url?: string, key?: string) {
  config.set('solver.server', url && key ? { url, key } : null)
}

const answerChecks =
  (explain: (request: SolverCheckRequest) => object[]): SolverAnswer =>
  (response, request) =>
    request.path === '/v1/capabilities'
      ? answerJson(CAPABILITIES)(response, request)
      : answerJson({ explanations: explain(JSON.parse(request.text)) })(response, request)

test.group('Solver check', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  group.each.teardown(() => useSolver())
  onSchoolDay(group)

  test('names the lessons and the people of a contradiction', async ({
    client,
    assert,
    cleanup,
  }) => {
    const solver = await startFakeSolver(
      answerChecks(({ problem }) => [
        {
          code: 'teacher_overloaded',
          origin: 'data',
          proven: true,
          sessionIds: problem.sessions.map(({ id }) => id),
          resourceIds: [problem.teachers[0].id, problem.profiles[0].id],
          rules: ['teacher_conflict'],
          values: { required: 40, available: 30 },
        },
        {
          code: 'something_new',
          origin: 'data',
          proven: false,
          sessionIds: ['0b8f6d0e-3c55-4b0c-9a55-6f2f3a1d0001'],
          resourceIds: [],
          rules: [],
        },
      ])
    )
    cleanup(solver.stop)
    useSolver(solver.settings.url, solver.settings.key)
    const draft = await createDraft(client)
    await draft.split([{ ...HOUR, count: 2 }])
    const lessons: any[] = await draft.list()

    const { missing, tooMany, findings } = await dataOf(
      draft.browser,
      'POST',
      `${draft.url}/solver-check`
    )
    assert.deepEqual([missing, tooMany], [[], []])
    const [known, unknown] = findings
    assert.sameMembers(
      known.lessonIds,
      lessons.map(({ id }) => id)
    )
    assert.containsSubset(known, { cause: 'teacher_overloaded', isProven: true, required: 40 })
    assert.sameDeepMembers(known.resources, [
      { kind: 'teacher', id: draft.martin.id },
      { kind: 'group', id: draft.classB.id },
    ])
    assert.containsSubset(unknown, { cause: 'other', isProven: false, lessonIds: [] })
  })

  test('names once what the solver repeats, one check at a time', async ({
    client,
    assert,
    cleanup,
  }) => {
    const solver = await startFakeSolver((response, request) => {
      const answer = answerChecks(({ problem }) => [
        {
          code: 'students_overloaded',
          proven: true,
          sessionIds: Array.from({ length: 900 }, () => problem.sessions[0].id),
          resourceIds: Array.from({ length: 900 }, () => problem.profiles[0].id),
          rules: [],
        },
      ])
      setTimeout(() => answer(response, request), 150)
    })
    cleanup(solver.stop)
    useSolver(solver.settings.url, solver.settings.key)
    const draft = await createDraft(client)
    await draft.split([HOUR])
    const url = `${draft.url}/solver-check`
    const [{ findings }, refusal] = await Promise.all([
      dataOf(draft.browser, 'POST', url),
      new Promise((resolve) => setTimeout(resolve, 100)).then(() =>
        codeOf(draft.browser, 'POST', url)
      ),
    ])
    assert.lengthOf(findings[0].lessonIds, 1)
    assert.lengthOf(findings[0].resources, 1)
    assert.equal(refusal, 'E_SOLVER_BUSY')
    assert.isNull(await codeOf(draft.browser, 'POST', url))
  })

  test('asks whether the draft can be improved, only to protect somebody', async ({
    client,
    assert,
    cleanup,
  }) => {
    const solver = await startFakeSolver((response, request) => {
      if (request.path === '/v1/capabilities') return answerJson(PROTECTING)(response, request)
      const { problem, timetable }: SolverCheckRequest = JSON.parse(request.text)
      const explanation = {
        code: 'unusable_timetable',
        proven: true,
        sessionIds: problem.sessions.map(({ id }) => id),
        resourceIds: [],
        rules: ['missing_session'],
      }
      return answerJson({ explanations: timetable ? [explanation] : [] })(response, request)
    })
    cleanup(solver.stop)
    useSolver(solver.settings.url, solver.settings.key)
    const draft = await createDraft(client)
    await draft.split([HOUR])
    const url = `${draft.url}/solver-check`
    const usual = await dataOf(draft.browser, 'POST', url)
    assert.isEmpty(usual.findings)
    const { findings } = await dataOf(draft.browser, 'POST', url, { protects: ['teachers'] })
    assert.containsSubset(findings, [{ cause: 'unusable_timetable', isProven: true }])
    assert.lengthOf(findings[0].lessonIds, 1)
  })

  test('sends nothing while something is missing', async ({ client, assert, cleanup }) => {
    const solver = await startFakeSolver()
    cleanup(solver.stop)
    useSolver(solver.settings.url, solver.settings.key)
    const draft = await createDraft(client)
    const { missing } = await dataOf(draft.browser, 'POST', `${draft.url}/solver-check`)
    assert.deepEqual(missing, [{ code: 'no_lessons', ids: [] }])
    assert.isEmpty(solver.requests)
  })

  test('says which numbers the solver cannot take', async ({ client, assert, cleanup }) => {
    const limits = { ...CAPABILITIES.limits, sessions: 1 }
    const solver = await startFakeSolver(answerJson({ ...CAPABILITIES, limits }))
    cleanup(solver.stop)
    useSolver(solver.settings.url, solver.settings.key)
    const draft = await createDraft(client)
    await draft.split([{ ...HOUR, count: 2 }])
    const { tooMany } = await dataOf(draft.browser, 'POST', `${draft.url}/solver-check`)
    assert.deepEqual(tooMany, ['sessions'])
    assert.lengthOf(solver.requests, 1)
  })

  test('is refused without a solver, outside of a draft and without the right', async ({
    client,
    assert,
  }) => {
    const draft = await createDraft(client)
    const url = `${draft.url}/solver-check`
    assert.equal(await codeOf(draft.browser, 'POST', url), 'E_SOLVER_MISSING')
    useSolver('http://127.0.0.1:1', FAKE_SOLVER_KEY)
    await draft.split([HOUR])
    assert.equal(await codeOf(draft.browser, 'POST', url), 'E_SOLVER_UNREACHABLE')
    await Timetable.query().where({ id: draft.id }).update({ state: 'archived' })
    assert.equal(await codeOf(draft.browser, 'POST', url), 'E_NOT_DRAFT')
    const { browser } = await signInStaff(client, 'school_life')
    assert.equal(await codeOf(browser, 'POST', url), 'E_RIGHT_MISSING')
  })

  test('explains a failure of the solver in production too', ({ assert }) => {
    const { error } = new HttpExceptionHandler().toBody(new SolverKeyRefused(), 'r', false)
    assert.equal(error.code, 'E_SOLVER_KEY_REFUSED')
    const unknown = new HttpExceptionHandler().toBody(new Error('secret'), 'r', false)
    assert.equal(unknown.error.code, 'INTERNAL_SERVER_ERROR')
  })

  test('keeps the expected number of pupils of a group', async ({ client, assert }) => {
    const { browser, classB } = await createDraft(client)
    const url = `/api/groups/${classB.id}`
    assert.isNull(await codeOf(browser, 'PATCH', url, { plannedSize: 28 }))
    const { plannedSize } = await Group.findOrFail(classB.id)
    const sheet = await dataOf(browser, 'GET', url)
    assert.deepEqual([plannedSize, sheet.plannedSize], [28, 28])
    assert.equal(await codeOf(browser, 'PATCH', url, { plannedSize: 0 }), 'VALIDATION_ERROR')
  })

  test('only sends numbers and names made for the request', async ({ assert }) => {
    await saveDemoSchool('2026-12-23')
    const { id: schoolYearId } = await SchoolYear.firstOrFail()
    const draft = await Timetable.query().where({ schoolYearId, state: 'draft' }).firstOrFail()
    await Room.query().whereNull('capacity').update({ capacity: 35 })
    const { problem, names, missing } = await prepareDraft(draft.id)
    assert.isEmpty(missing)
    assert.isAbove(problem.sessions.length, 300)
    const texts = [...new Set(textsOf(problem))].filter((text) => !WORDS.includes(text))
    for (const text of texts) {
      assert.match(text, NAME)
      assert.notEqual(names.find(text)?.id, text)
      assert.isNotNull(names.find(text))
    }
  }).timeout(60_000)
})
