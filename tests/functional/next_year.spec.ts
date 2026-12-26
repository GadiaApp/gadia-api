import { randomUUID } from 'node:crypto'
import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Course from '#models/course'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import SchoolYear from '#models/school_year'
import Teaching from '#models/teaching'
import { findCourse, findSubject } from '#tests/helpers/courses'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import { listAccesses } from '#tests/helpers/logs'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'

const NEXT = { name: '2027-2028', startsOn: '2027-09-01', endsOn: '2028-08-31' }

async function setup(client: ApiClient) {
  const school = await createFamilies()
  const { browser } = await signInStaff(client, 'management')
  const fromId = school.classB.schoolYearId
  const next = await SchoolYear.create(NEXT)
  const url = `/api/years/${next.id}`
  const copy = (withCourses = true) =>
    dataOf(browser, 'POST', `${url}/copy`, { fromId, withCourses })
  return { ...school, browser, fromId, next, url, copy }
}

const groupsOf = async (schoolYearId: string) => {
  const groups = await Group.query().where({ schoolYearId }).orderBy('name')
  return groups.map(({ kind, name, levelId }) => [kind, name, levelId])
}

async function coursesOf(schoolYearId: string) {
  const courses = await Course.query()
    .where({ schoolYearId })
    .preload('subject')
    .preload('groups', (groups) => groups.orderBy('name'))
    .preload('teachings')
  return courses.map(({ subject, weeklyMinutes, groups, teachings }) => ({
    subject: subject.name,
    weeklyMinutes,
    groups: groups.map(({ name }) => name),
    teachers: teachings.length,
  }))
}

test.group('Next year', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('takes the classes and the courses, but nobody', async ({ client, assert }) => {
    const { fromId, next, classB, copy } = await setup(client)
    const maths = await findCourse(classB.id, 'Mathématiques')
    await maths.merge({ weeklyMinutes: 240 }).save()
    const before = await Teaching.all()
    assert.deepEqual(await copy(), { groups: 4, courses: 1 })
    assert.deepEqual(await groupsOf(next.id), await groupsOf(fromId))
    assert.deepEqual(await coursesOf(next.id), [
      { subject: 'Mathématiques', weeklyMinutes: 240, groups: ['2de B'], teachers: 0 },
    ])
    const enrolled = await Enrolment.query().whereHas('group', (one) =>
      one.where({ schoolYearId: next.id })
    )
    assert.lengthOf(enrolled, 0)
    const after = await Teaching.all()
    assert.lengthOf(after, before.length)
  })

  test('only receives what is missing', async ({ client, assert }) => {
    const { next, classB, copy } = await setup(client)
    await findCourse(classB.id, 'Mathématiques')
    const mine = await Group.create({ schoolYearId: next.id, kind: 'class', name: '2DE b' })
    assert.deepEqual(await copy(false), { groups: 3, courses: 0 })
    assert.deepEqual(await copy(), { groups: 0, courses: 1 })
    assert.deepEqual(await copy(), { groups: 0, courses: 0 })
    await mine.refresh()
    assert.isNull(mine.levelId)
    const [course] = await coursesOf(next.id)
    assert.deepEqual(course.groups, ['2DE b'])
  })

  test('keeps two courses of a subject with the same group, not a closed subject', async ({
    client,
    assert,
  }) => {
    const { fromId, next, classB, copy } = await setup(client)
    const { id: subjectId } = await findSubject('EPS')
    for (const weeklyMinutes of [60, 120]) {
      const course = await Course.create({ schoolYearId: fromId, subjectId, weeklyMinutes })
      await course.related('groups').attach({ [classB.id]: { school_year_id: fromId } })
    }
    const maths = await findSubject('Mathématiques')
    await maths.merge({ isActive: false }).save()
    assert.deepEqual(await copy(), { groups: 4, courses: 2 })
    const courses = await coursesOf(next.id)
    assert.sameMembers(
      courses.map(({ weeklyMinutes }) => weeklyMinutes),
      [60, 120]
    )
  })

  test('is only copied by the management, into an open year', async ({ client, assert }) => {
    const { browser, fromId, next, url } = await setup(client)
    const { browser: other } = await signInStaff(client, 'school_life')
    const body = { fromId, withCourses: true }
    assert.equal(await codeOf(other, 'POST', `${url}/copy`, body), 'E_RIGHT_MISSING')
    assert.equal(await codeOf(other, 'GET', `${url}/preparation`), 'E_RIGHT_MISSING')
    const former = { name: '2024-2025', startsOn: '2024-09-01', endsOn: '2025-08-31' }
    const { id: oldId } = await SchoolYear.create(former)
    assert.equal(await codeOf(browser, 'POST', `/api/years/${oldId}/copy`, body), 'E_YEAR_OVER')
    for (const wrong of [next.id, randomUUID()]) {
      const code = await codeOf(browser, 'POST', `${url}/copy`, { ...body, fromId: wrong })
      assert.equal(code, 'E_REFERENCE_NOT_FOUND')
    }
    assert.lengthOf(await groupsOf(next.id), 0)
  })

  test('shows what is left to do', async ({ client, assert }) => {
    const { browser, next, url, copy, lea } = await setup(client)
    await copy()
    const read = () => dataOf(browser, 'GET', `${url}/preparation`)
    assert.deepEqual(await read(), {
      classes: 3,
      groups: 1,
      placed: 0,
      toPlace: 4,
      courses: 1,
      coursesWithTeacher: 0,
      accountsToActivate: 0,
    })
    const classB = await Group.query().where({ schoolYearId: next.id, name: '2de B' }).firstOrFail()
    await dataOf(browser, 'POST', `/api/groups/${classB.id}/pupils`, { pupilIds: [lea.id] })
    assert.containsSubset(await read(), { placed: 1, toPlace: 3 })
    const lines = await listAccesses()
    assert.isTrue(lines.some(({ action }) => action === 'class.manage'))
  })

  test('lists the pupils to place with their present class', async ({ client, assert }) => {
    const { browser, url, copy, next, lea, paul, fromId } = await setup(client)
    await copy()
    const read = async () => {
      const pupils = await dataOf(browser, 'GET', `${url}/unplaced-pupils`)
      return pupils.map(({ id, formerClass }: any) => [id, formerClass])
    }
    assert.lengthOf(await read(), 4)
    assert.deepInclude(await read(), [lea.id, '2de B'])
    const classB = await Group.query().where({ schoolYearId: next.id, name: '2de B' }).firstOrFail()
    await dataOf(browser, 'POST', `/api/groups/${classB.id}/pupils`, { pupilIds: [lea.id] })
    await Enrolment.query().where({ pupilId: paul.id }).update({ endsOn: '2026-09-20' })
    const left = await read()
    assert.lengthOf(left, 2)
    assert.notDeepInclude(left, [lea.id, '2de B'])
    assert.deepEqual(await dataOf(browser, 'GET', `/api/years/${fromId}/unplaced-pupils`), [])
  })

  test('sorts the sheets of codes by the class to come', async ({ client, assert }) => {
    const { browser, copy, next, lea } = await setup(client)
    await copy()
    const classA = await Group.query().where({ schoolYearId: next.id, name: '2de A' }).firstOrFail()
    await dataOf(browser, 'POST', `/api/groups/${classA.id}/pupils`, { pupilIds: [lea.id] })
    const issue = async (body: object) => {
      const sheets = await dataOf(browser, 'POST', '/api/accounts/codes', {
        personIds: [lea.id],
        ...body,
      })
      return sheets[0].classes
    }
    assert.deepEqual(await issue({}), ['2de B'])
    assert.deepEqual(await issue({ yearId: next.id }), ['2de A'])
    const wrong = { personIds: [lea.id], yearId: randomUUID() }
    assert.equal(
      await codeOf(browser, 'POST', '/api/accounts/codes', wrong),
      'E_STRUCTURE_NOT_FOUND'
    )
    const former = { name: '2024-2025', startsOn: '2024-09-01', endsOn: '2025-08-31' }
    const { id: yearId } = await SchoolYear.create(former)
    const old = { personIds: [lea.id], yearId }
    assert.equal(await codeOf(browser, 'POST', '/api/accounts/codes', old), 'E_YEAR_OVER')
  })
})
