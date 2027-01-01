import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import { DateTime } from 'luxon'
import config from '@adonisjs/core/services/config'
import testUtils from '@adonisjs/core/services/test_utils'
import type { SolverElectivesRequest } from '#contracts/solver'
import Course from '#models/course'
import ElectivePlan from '#models/elective_plan'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import Level from '#models/level'
import PupilChoice from '#models/pupil_choice'
import SchoolYear from '#models/school_year'
import { purgeChoices } from '#services/year_plan/choices'
import { findSubject } from '#tests/helpers/courses'
import { answerJson, CAPABILITIES, startFakeSolver } from '#tests/helpers/fake_solver'
import { addGuardian, createFamilies, signInStaff } from '#tests/helpers/family'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'

const NEXT = { name: '2027-2028', startsOn: '2027-09-01', endsOn: '2028-08-31' }
const PREPARING = { ...CAPABILITIES, preparations: ['electives', 'classes'] }

/**
 * One group for each subject, each in its own block
 */
const placeEverybody = ({ subjects, choices }: SolverElectivesRequest) => ({
  groups: subjects.map(({ id }, block) => ({ subjectId: id, block })),
  shares: choices.map(({ id, size, subjectIds }) => ({
    ...{ choiceId: id, size },
    groups: subjectIds.map((one) => subjects.findIndex((subject) => subject.id === one)),
  })),
})

/**
 * Léa and Nina of 2de B will be in Première. Both take maths, each with another subject.
 */
async function setup(client: ApiClient, cleanup: TestContext['cleanup']) {
  const school = await createFamilies()
  const { browser, person } = await signInStaff(client, 'management')
  const next = await SchoolYear.create(NEXT)
  const level = await Level.create({ name: 'Première', position: 20 })
  const [maths, physics, arts] = await Promise.all(
    ['Maths', 'Physique', 'Arts'].map((name) => findSubject(name))
  )
  const state = { capabilities: PREPARING as object, answer: placeEverybody }
  const solver = await startFakeSolver((response, request) =>
    answerJson(
      request.path === '/v1/capabilities'
        ? state.capabilities
        : state.answer(JSON.parse(request.text))
    )(response, request)
  )
  cleanup(solver.stop)
  config.set('solver.server', solver.settings)

  const year = `/api/years/${next.id}`
  const url = `${year}/levels/${level.id}`
  const choose = (pupilIds: string[], subjectIds: string[]) =>
    codeOf(browser, 'PUT', `${year}/choices`, { pupilIds, levelId: level.id, subjectIds })
  const read = () => dataOf(browser, 'GET', `${url}/electives`)
  const offer = (subjectId: string) => ({ subjectId, minSize: 1, maxSize: 35, maxTogether: 2 })
  const set = (version = 0) =>
    codeOf(browser, 'PUT', `${url}/electives`, {
      ...{ version, blocks: 3 },
      offers: [maths, physics, arts].map(({ id }) => offer(id)),
    })
  const prepare = async () => {
    await choose([school.lea.id], [maths.id, physics.id])
    await choose([school.pupilOfMartin.id], [maths.id, arts.id])
    await set()
    return dataOf(browser, 'POST', `${url}/elective-plan`)
  }
  return {
    ...school,
    ...{ browser, person, next, level, maths, physics, arts, solver, state, year, url },
    ...{ choose, read, set, prepare },
  }
}

test.group('Elective groups', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  group.each.teardown(() => config.set('solver.server', null))
  onSchoolDay(group)

  test('keeps one choice for each pupil, and forgets it when asked', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { browser, year, lea, pupilOfMartin, maths, arts, level, choose } = await setup(
      client,
      cleanup
    )
    assert.isNull(await choose([lea.id, pupilOfMartin.id], [maths.id]))
    assert.isNull(await choose([lea.id], [arts.id]))
    const choiceOf = async (id: string) => {
      const pupils = await dataOf(browser, 'GET', `${year}/choices`)
      return pupils.find((one: any) => one.id === id).choice
    }
    assert.deepEqual(await choiceOf(lea.id), { levelId: level.id, subjectIds: [arts.id] })
    const other = await choiceOf(pupilOfMartin.id)
    assert.deepEqual(other.subjectIds, [maths.id])
    assert.isNull(await choose([lea.id], []))
    assert.isNull(await choiceOf(lea.id))
  })

  test('lets nobody choose for their own family, or for an unknown subject', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { person, lea, maths, level, choose } = await setup(client, cleanup)
    assert.equal(await choose([lea.id], [level.id]), 'E_REFERENCE_NOT_FOUND')
    await addGuardian(person, lea)
    assert.equal(await choose([lea.id], [maths.id]), 'E_OWN_FAMILY')
    assert.lengthOf(await PupilChoice.all(), 0)
  })

  test('sends numbers of pupils, and nobody in particular', async ({ client, assert, cleanup }) => {
    const { solver, lea, maths, prepare } = await setup(client, cleanup)
    await prepare()
    const { text } = solver.requests.at(-1)!
    for (const secret of [lea.id, maths.id, 'Léa', 'Maths']) assert.notInclude(text, secret)
    const { blocks, choices } = JSON.parse(text)
    assert.equal(blocks, 3)
    assert.deepEqual(
      choices.map(({ size }: any) => size),
      [1, 1]
    )
  })

  test('makes the groups, their pupils and their courses only once applied', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { browser, next, lea, pupilOfMartin, maths, read, prepare } = await setup(client, cleanup)
    const empty = { schoolYearId: next.id, kind: 'group' as const, name: 'première maths 1a' }
    const copied = await Group.create(empty)
    const { id } = await prepare()
    const { plan } = await read()
    assert.isFalse(plan.isOutdated)
    assert.lengthOf(await Enrolment.query().where('startsOn', NEXT.startsOn), 0)

    const url = `/api/elective-plans/${id}/apply`
    assert.equal(await codeOf(browser, 'POST', url, { version: 9 }), 'E_CHANGED_MEANWHILE')
    assert.isNull(await codeOf(browser, 'POST', url, { version: 1 }))
    const groups = await Group.query().where('schoolYearId', next.id).orderBy('name')
    assert.sameMembers(
      groups.map(({ name }) => name),
      ['première maths 1a', 'Première Physique 2A', 'Première Arts 3A']
    )
    const inMaths = await Enrolment.query().where('groupId', copied.id)
    assert.sameMembers(
      inMaths.map(({ pupilId }) => pupilId),
      [lea.id, pupilOfMartin.id]
    )
    assert.isTrue(inMaths.every(({ startsOn }) => startsOn === NEXT.startsOn))
    const courses = await Course.query().where('schoolYearId', next.id)
    assert.lengthOf(courses, 3)
    assert.include(
      courses.map(({ subjectId }) => subjectId),
      maths.id
    )
    const after = await read()
    assert.isNull(after.plan)
  })

  test('never fills a group that already has pupils', async ({ client, assert, cleanup }) => {
    const { browser, next, lea, prepare } = await setup(client, cleanup)
    const { id } = await prepare()
    const values = { schoolYearId: next.id, kind: 'group' as const, name: 'Première Maths 1A' }
    const filled = await Group.create(values)
    await Enrolment.create({
      ...{ pupilId: lea.id, groupId: filled.id, kind: 'group' },
      ...{ startsOn: NEXT.startsOn, endsOn: NEXT.endsOn },
    })
    const url = `/api/elective-plans/${id}/apply`
    assert.equal(await codeOf(browser, 'POST', url, { version: 1 }), 'E_NAME_TAKEN')
    assert.lengthOf(await Group.query().where('schoolYearId', next.id), 1)
  })

  test('refuses a proposal once somebody has chosen something else', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { browser, lea, arts, choose, read, prepare } = await setup(client, cleanup)
    const { id } = await prepare()
    await choose([lea.id], [arts.id])
    const { plan } = await read()
    assert.isTrue(plan.isOutdated)
    const url = `/api/elective-plans/${id}/apply`
    assert.equal(await codeOf(browser, 'POST', url, { version: 1 }), 'E_CHANGED_MEANWHILE')
  })

  test('only moves a pupil to groups that suit their choice', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { browser, lea, read, prepare } = await setup(client, cleanup)
    const { id } = await prepare()
    const url = `/api/elective-plans/${id}/pupils`
    const move = (version: number, groups: number[]) =>
      codeOf(browser, 'PUT', url, { version, pupilId: lea.id, groups })
    assert.equal(await move(1, [0, 2]), 'E_MOVE_REFUSED')
    assert.equal(await move(1, [0]), 'E_MOVE_REFUSED')
    assert.isNull(await move(1, []))
    assert.isNull(await move(2, [0, 1]))
    const { plan } = await read()
    assert.sameMembers(plan.pupils.find((one: any) => one.id === lea.id).groups, [0, 1])
  })

  test('keeps nothing from an answer that gives a pupil another subject', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { browser, lea, maths, physics, state, url, choose, set } = await setup(client, cleanup)
    await choose([lea.id], [maths.id, physics.id])
    await set()
    state.answer = (request) => {
      const answer = placeEverybody(request)
      return { ...answer, shares: answer.shares.map((share) => ({ ...share, groups: [0, 2] })) }
    }
    assert.equal(await codeOf(browser, 'POST', `${url}/elective-plan`), 'E_INVALID_GRID')
    assert.lengthOf(await ElectivePlan.all(), 0)
  })

  test('says what is missing, and when the solver is too old', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { browser, lea, maths, state, url, choose, set } = await setup(client, cleanup)
    const propose = () => codeOf(browser, 'POST', `${url}/elective-plan`)
    await set()
    assert.equal(await propose(), 'E_ELECTIVES_BLOCKED')
    await choose([lea.id], [maths.id])
    state.capabilities = CAPABILITIES
    assert.equal(await propose(), 'E_SOLVER_INCOMPATIBLE')
    assert.equal(await set(), 'E_CHANGED_MEANWHILE')
  })

  test('is for the management; the school life only writes the choices', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { year, url, lea, maths, level } = await setup(client, cleanup)
    const { browser } = await signInStaff(client, 'school_life')
    const body = { pupilIds: [lea.id], levelId: level.id, subjectIds: [maths.id] }
    assert.isNull(await codeOf(browser, 'PUT', `${year}/choices`, body))
    assert.equal(await codeOf(browser, 'GET', `${url}/electives`), 'E_RIGHT_MISSING')
    const { browser: other } = await signInStaff(client, 'admin')
    assert.equal(await codeOf(other, 'GET', `${year}/choices`), 'E_RIGHT_MISSING')
  })

  test('erases the proposals after the start of the year, the choices after its end', async ({
    client,
    assert,
    cleanup,
  }) => {
    const { prepare } = await setup(client, cleanup)
    await prepare()
    const purgeOn = (day: string) => purgeChoices(DateTime.fromISO(`${day}T10:00:00Z`))
    assert.deepEqual(await purgeOn('2027-10-01'), { choices: 0, plans: 0 })
    assert.deepEqual(await purgeOn('2027-10-03'), { choices: 0, plans: 1 })
    assert.deepEqual(await purgeOn('2028-09-01'), { choices: 2, plans: 0 })
  })
})
