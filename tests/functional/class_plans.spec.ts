import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import { DateTime } from 'luxon'
import config from '@adonisjs/core/services/config'
import testUtils from '@adonisjs/core/services/test_utils'
import type { SolverClassesRequest } from '#contracts/solver'
import Course from '#models/course'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import Level from '#models/level'
import Measure from '#models/measure'
import PlacementWish from '#models/placement_wish'
import SchoolYear from '#models/school_year'
import SupportPlan from '#models/support_plan'
import { readBehaviour } from '#services/year_plan/behaviour'
import { purgeChoices } from '#services/year_plan/choices'
import { findSubject } from '#tests/helpers/courses'
import { answerJson, CAPABILITIES, startFakeSolver } from '#tests/helpers/fake_solver'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import { lendRights } from '#tests/helpers/loans'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'

const NEXT = { name: '2027-2028', startsOn: '2027-09-01', endsOn: '2028-08-31' }
const PREPARING = { ...CAPABILITIES, preparations: ['electives', 'classes'] }
const PRIORITIES = ['options', 'apart', 'together', 'behaviour', 'sizes']

/**
 * The first pupil in the first class, the second one in the second class, and so on. Those who
 * are locked stay.
 */
const takeTurns = ({ classes, students }: SolverClassesRequest) => ({
  placements: students.map(({ id, lockedClassId }, rank) => ({
    studentId: id,
    classId: lockedClassId ?? classes[rank % classes.length].id,
  })),
})

/**
 * Léa and Nina of 2de B go up to Première, which has two classes. Léa has Latin.
 */
async function setup(client: ApiClient, cleanup: TestContext['cleanup']) {
  const school = await createFamilies()
  const { browser, person } = await signInStaff(client, 'management')
  const next = await SchoolYear.create(NEXT)
  const level = await Level.create({ name: 'Première', position: 2 })
  const base = { schoolYearId: next.id, levelId: level.id, kind: 'class' as const }
  const classA = await Group.create({ ...base, name: '1re X' })
  const classC = await Group.create({ ...base, name: '1re Y', plannedSize: 24 })
  const latin = await findSubject('Latin')
  const solver = await startFakeSolver((response, request) =>
    answerJson(
      request.path === '/v1/capabilities' ? PREPARING : takeTurns(JSON.parse(request.text))
    )(response, request)
  )
  cleanup(solver.stop)
  config.set('solver.server', solver.settings)

  const { lea, pupilOfMartin: nina } = school
  const year = `/api/years/${next.id}`
  const url = `${year}/levels/${level.id}`
  await codeOf(browser, 'PUT', `${year}/options`, {
    ...{ pupilIds: [lea.id], added: [latin.id], removed: [] },
  })
  const read = () => dataOf(browser, 'GET', `${url}/classes`)
  const propose = () => dataOf(browser, 'POST', `${url}/class-plan`)
  const asked = (): SolverClassesRequest => JSON.parse(solver.requests.at(-1)!.text)
  const classOf = async (id: string) => {
    const { plan } = await read()
    return plan.pupils.find((one: any) => one.id === id)
  }
  return {
    ...school,
    ...{ browser, person, next, level, classA, classC, latin, solver, lea, nina, year, url },
    ...{ read, propose, asked, classOf },
  }
}

test.group('Classes of the next year', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  group.each.teardown(() => config.set('solver.server', null))
  onSchoolDay(group)

  test('says everything to the solver without naming anybody', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { browser, next, level, url, lea, nina, latin, classA, classC, person, ...school } =
      await setup(client, cleanup)
    const [firstPupilId, secondPupilId] = [lea.id, nina.id].toSorted()
    await PlacementWish.create({
      schoolYearId: next.id,
      firstPupilId,
      secondPupilId,
      kind: 'never',
    })
    await Measure.create({
      ...{ pupilId: nina.id, authorId: person.id, pronouncedBy: person.id },
      ...{ type: 'warning', state: 'given', reason: 'Insultes', version: 1 },
      givenOn: '2026-10-05',
    })
    const setting = {
      ...{ version: 0, maxElectives: 5, priorities: PRIORITIES.toReversed() },
      classes: [{ classId: classA.id, maxSize: 30 }],
      rules: [{ subjectId: latin.id, classIds: [classA.id], maxClasses: null, isSpread: false }],
      ...{ gathered: [], planTypes: [] },
    }
    assert.isNull(await codeOf(browser, 'PUT', `${url}/classes`, setting))
    await school.propose()

    const { text } = school.solver.requests.at(-1)!
    for (const secret of [lea.id, nina.id, latin.id, classA.id, level.id, 'Insultes', 'warning'])
      assert.notInclude(text, secret)
    const { classes, students, pairs, maxElectives, priorities } = school.asked()
    assert.deepEqual(
      classes.map(({ capacity, optionIds }) => [capacity, optionIds.length]),
      [
        [30, 1],
        [24, 0],
      ]
    )
    assert.sameMembers(
      students.map(({ band }) => band),
      [0, 2]
    )
    assert.deepEqual(
      pairs.map(({ kind }) => kind),
      ['keepApart']
    )
    assert.equal(maxElectives, 5)
    assert.deepEqual(priorities, ['sizes', 'bands', 'together', 'apart', 'options'])
    assert.notProperty(school.asked(), 'traits')

    const { plan } = await school.read()
    const counts = plan.marked.map(({ count }: any) => count)
    assert.sameMembers(counts, [0, 1])
    assert.notInclude(JSON.stringify(plan.pupils), 'band')
    assert.isDefined(classC)
  })

  test('tells the solver who has something in common, but not what', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { browser, url, person, lea, nina, classA, classC, ...school } = await setup(
      client,
      cleanup
    )
    const plan = { authorId: person.id, startsOn: '2026-09-01', endsOn: '2027-07-05', version: 1 }
    const { adjustments, agreedOn } = { adjustments: ['Tiers temps'], agreedOn: '2026-09-15' }
    await SupportPlan.createMany([
      { ...plan, adjustments, agreedOn, pupilId: lea.id, type: 'pap' },
      { ...plan, adjustments, agreedOn: null, pupilId: nina.id, type: 'pap' },
      { ...plan, adjustments, agreedOn, pupilId: nina.id, type: 'pai' },
    ])
    const setting = {
      ...{ version: 0, maxElectives: null, classes: [], rules: [] },
      priorities: ['supportPlans', 'options', 'formerClasses', 'repeaters', 'sizes'],
      ...{ gathered: ['formerClasses'], planTypes: ['pap'] },
    }
    const write = (change: object) =>
      codeOf(browser, 'PUT', `${url}/classes`, { ...setting, ...change })
    assert.equal(await write({ priorities: ['options', 'ages'] }), 'VALIDATION_ERROR')
    assert.isNull(await write({}))
    await school.propose()

    const { traits, priorities, students } = school.asked()
    assert.deepEqual(
      traits!.map(({ kind, sets }) => [kind, sets.map((set) => set.length)]),
      [
        ['spread', [1]],
        ['gather', [2]],
      ]
    )
    assert.deepEqual(priorities, [
      ...[{ traitId: traits![0].id }, 'options', { traitId: traits![1].id }, 'sizes'],
      ...['apart', 'together', 'bands'],
    ])
    assert.isTrue(students.every(({ band }) => band === null))
    const { text } = school.solver.requests.at(-1)!
    for (const secret of ['pap', 'supportPlans', 'formerClasses', 'Tiers temps', lea.id])
      assert.notInclude(text, secret)

    const { plan: proposal, ...read } = await school.read()
    assert.containsSubset(read, { gathered: ['formerClasses'], planTypes: ['pap'] })
    const countsOf = (code: string) =>
      proposal.traits.filter((one: any) => one.code === code).map(({ count }: any) => count)
    assert.sameMembers(countsOf('supportPlans'), [0, 1])
    assert.deepEqual(countsOf('formerClasses'), [1, 1])
    assert.deepEqual(countsOf('repeaters'), [0, 0])
    assert.isEmpty(countsOf('ages'))
  })

  test('only puts a pupil in a class of their training', async ({ client, assert, cleanup }) => {
    const school = await setup(client, cleanup)
    const { browser, level, classA, classC, lea, nina, year, propose, solver, classOf } = school
    const add = async (name: string, hasElectives: boolean) => {
      const body = { name, hasElectives }
      const { id } = await dataOf(browser, 'POST', `/api/levels/${level.id}/trainings`, body)
      return id as string
    }
    const [general, sti] = [await add('Générale', true), await add('STI2D', false)]
    const allow = (id: string, trainingIds: string[]) =>
      codeOf(browser, 'PUT', `/api/groups/${id}/trainings`, { trainingIds })
    await allow(classA.id, [sti])
    await allow(classC.id, [general])
    const note = { pupilIds: [lea.id], trainingId: sti }
    assert.isNull(await codeOf(browser, 'PUT', `${year}/pupil-trainings`, note))
    await propose()
    assert.containsSubset(await classOf(lea.id), { classId: classA.id })
    assert.containsSubset(await classOf(nina.id), { classId: classC.id })
    const calls = solver.requests.filter(({ path }) => path === '/v1/classes')
    assert.lengthOf(calls, 2)

    await codeOf(browser, 'PUT', `${year}/pupil-trainings`, { ...note, trainingId: general })
    const { plan } = await school.read()
    assert.isTrue(plan.isStale)
  })

  test('sorts the pupils by what happened in the former year', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { next, person, lea, nina, paul } = await setup(client, cleanup)
    const give = (pupilId: string, type: string, state = 'given', givenOn = '2026-10-05') =>
      Measure.create({
        ...{ pupilId, authorId: person.id, pronouncedBy: type === 'warning' ? person.id : null },
        ...({ type, state, reason: 'Bavardages', version: 1, givenOn } as any),
      })
    await give(lea.id, 'work')
    await give(lea.id, 'detention', 'done')
    await give(nina.id, 'warning', 'cancelled')
    await give(paul.id, 'warning', 'given', '2025-10-05')
    const bandOf = async (id: string) => {
      const behaviour = await readBehaviour(next, '2026-10-12')
      return behaviour.get(id)?.band
    }
    assert.equal(await bandOf(lea.id), 1)
    assert.isUndefined(await bandOf(nina.id))
    assert.isUndefined(await bandOf(paul.id))
    await give(lea.id, 'detention')
    assert.equal(await bandOf(lea.id), 2)
  })

  test('leaves a pupil where somebody keeps them', async ({ client, assert, cleanup }) => {
    const { browser, lea, classA, classC, propose, classOf, asked } = await setup(client, cleanup)
    const { id } = await propose()
    const before = await classOf(lea.id)
    const other = before.classId === classA.id ? classC.id : classA.id
    const move = { version: 1, pupilId: lea.id, classId: other, isKept: true }
    assert.isNull(await codeOf(browser, 'PUT', `/api/class-plans/${id}/pupils`, move))
    const again = await codeOf(browser, 'PUT', `/api/class-plans/${id}/pupils`, move)
    assert.equal(again, 'E_CHANGED_MEANWHILE')
    await propose()
    assert.lengthOf(
      asked().students.filter(({ lockedClassId }) => lockedClassId),
      1
    )
    assert.deepEqual(await classOf(lea.id), { id: lea.id, classId: other, isKept: true })
  })

  test('puts the pupils in their classes and makes the option groups once applied', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { browser, next, lea, nina, latin, propose, read, classOf } = await setup(client, cleanup)
    const { id } = await propose()
    const { classId: planned } = await classOf(lea.id)
    const isThere = Enrolment.query().where('startsOn', '>=', next.startsOn)
    assert.isEmpty(await isThere.clone())
    const url = `/api/class-plans/${id}/apply`
    assert.isNull(await codeOf(browser, 'POST', url, { version: 1 }))
    const placed = await isThere.clone().where('kind', 'class')
    assert.sameMembers(
      placed.map(({ pupilId }) => pupilId),
      [lea.id, nina.id]
    )
    assert.equal(placed.find(({ pupilId }) => pupilId === lea.id)!.groupId, planned)
    const courses = await Course.query().where({ schoolYearId: next.id }).preload('groups')
    assert.lengthOf(courses, 1)
    assert.equal(courses[0].subjectId, latin.id)
    assert.equal(courses[0].groups[0].id, planned)
    const { plan } = await read()
    assert.isNull(plan)
  })

  test('applies nothing once a pupil has other options', async ({ client, assert, cleanup }) => {
    const { browser, year, nina, latin, next, propose, read } = await setup(client, cleanup)
    const { id } = await propose()
    const change = { pupilIds: [nina.id], added: [latin.id], removed: [] }
    await codeOf(browser, 'PUT', `${year}/options`, change)
    const { plan } = await read()
    assert.isTrue(plan.isStale)
    const code = await codeOf(browser, 'POST', `/api/class-plans/${id}/apply`, { version: 1 })
    assert.equal(code, 'E_CHANGED_MEANWHILE')
    assert.isEmpty(await Enrolment.query().where('startsOn', '>=', next.startsOn))
  })

  test('opens nothing to somebody who only borrows the classes', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { person, url, propose } = await setup(client, cleanup)
    const { id } = await propose()
    const borrower = await signInStaff(client, 'supervisor')
    await lendRights(person.id, borrower.person.id, 'class.manage')
    const codes = await Promise.all([
      codeOf(borrower.browser, 'GET', `${url}/classes`),
      codeOf(borrower.browser, 'POST', `${url}/class-plan`),
      codeOf(borrower.browser, 'POST', `/api/class-plans/${id}/apply`, { version: 1 }),
      codeOf(borrower.browser, 'DELETE', `/api/class-plans/${id}`),
    ])
    assert.deepEqual([...new Set(codes)], ['E_RIGHT_MISSING'])
  })

  test('forgets a proposal 30 days after the start of the year', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { propose } = await setup(client, cleanup)
    await propose()
    const purgeOn = (day: string) => purgeChoices(DateTime.fromISO(`${day}T10:00:00Z`))
    assert.containsSubset(await purgeOn('2027-10-01'), { classPlans: 0 })
    assert.containsSubset(await purgeOn('2027-10-02'), { classPlans: 1 })
  })
})
