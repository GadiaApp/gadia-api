import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Group from '#models/group'
import Teaching from '#models/teaching'
import { findSubject } from '#tests/helpers/courses'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import { createPerson } from '#tests/helpers/people'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'

async function setup(client: ApiClient) {
  const school = await createFamilies()
  const { browser } = await signInStaff(client, 'management')
  const { id: subjectId } = await findSubject('EPS')
  const url = `/api/subjects/${subjectId}/teachers`
  const read = async (): Promise<string[]> => {
    const teachers = await dataOf(browser, 'GET', url)
    return teachers.map(({ id }: { id: string }) => id)
  }
  const choose = (...teacherIds: string[]) => codeOf(browser, 'PUT', url, { teacherIds })
  return { ...school, browser, subjectId, url, read, choose }
}

test.group('Teachers of a subject', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('are chosen once for the whole school', async ({ client, assert }) => {
    const { browser, url, read, choose, martin, substitute } = await setup(client)
    assert.deepEqual(await read(), [])
    assert.isNull(await choose(martin.id, substitute.id))
    assert.sameMembers(await read(), [martin.id, substitute.id])
    assert.isNull(await choose(substitute.id))
    assert.deepEqual(await read(), [substitute.id])
    const [teacher] = await dataOf(browser, 'GET', url)
    assert.sameMembers(Object.keys(teacher), [
      'id',
      'firstName',
      'lastName',
      'subjects',
      'isNew',
      'origin',
    ])
  })

  test('are listed at once, with all their subjects', async ({ client, assert }) => {
    const { browser, subjectId, choose, martin, substitute, lea } = await setup(client)
    const english = await findSubject('Anglais')
    const all = '/api/subject-teachers'
    assert.deepEqual(await dataOf(browser, 'GET', all), [])
    await choose(martin.id, substitute.id)
    await codeOf(browser, 'PUT', `/api/subjects/${english.id}/teachers`, {
      teacherIds: [martin.id],
    })
    const teachers: { id: string; subjectIds: string[] }[] = await dataOf(browser, 'GET', all)
    const found = new Map(teachers.map(({ id, subjectIds }) => [id, subjectIds]))
    assert.sameMembers([...found.keys()], [martin.id, substitute.id])
    assert.sameMembers(found.get(martin.id)!, [subjectId, english.id])
    assert.deepEqual(found.get(substitute.id), [subjectId])
    const teacher = await signInAs(client, martin.id)
    assert.equal(await codeOf(teacher, 'GET', all), 'E_RIGHT_MISSING')
    const pupil = await signInAs(client, lea.id)
    assert.equal(await codeOf(pupil, 'GET', all), 'E_RIGHT_MISSING')
  })

  test('do not see any pupil because of it', async ({ client, assert }) => {
    const { choose, classB, browser } = await setup(client)
    const newcomer = await createPerson('Enzo', 'Rey')
    assert.isNull(await choose(newcomer.id))
    assert.lengthOf(await Teaching.query().where({ teacherId: newcomer.id }), 0)
    const found = await dataOf(browser, 'GET', '/api/teachers?search=enzo')
    assert.containsSubset(found, [{ id: newcomer.id, isNew: true }])
    const teacher = await signInAs(client, newcomer.id)
    assert.isNotNull(await codeOf(teacher, 'GET', `/api/groups/${classB.id}`))
  })

  test('receive whoever is given one of its courses', async ({ client, assert }) => {
    const { browser, subjectId, classB, martin, read, choose } = await setup(client)
    const courses = `/api/years/${classB.schoolYearId}/courses`
    const teachers = [{ teacherId: martin.id }]
    const { id } = await dataOf(browser, 'POST', courses, {
      subjectId,
      groupIds: [classB.id],
      teachers,
    })
    assert.deepEqual(await read(), [martin.id])
    assert.isNull(await choose())
    assert.deepEqual(await read(), [])
    const kept = await Teaching.query().where({ courseId: id })
    assert.lengthOf(kept, 1)
    assert.isNull(kept[0].endsOn)
  })

  test('are never pupils, and are left to those who manage classes', async ({ client, assert }) => {
    const { url, read, choose, lea, martin } = await setup(client)
    assert.equal(await choose(lea.id), 'E_TEACHER_REFUSED')
    assert.equal(await choose(martin.id, martin.id), 'VALIDATION_ERROR')
    assert.deepEqual(await read(), [])
    const teacher = await signInAs(client, martin.id)
    assert.equal(await codeOf(teacher, 'GET', url), 'E_RIGHT_MISSING')
    assert.equal(await codeOf(teacher, 'PUT', url, { teacherIds: [] }), 'E_RIGHT_MISSING')
  })

  test('do not keep a subject from being deleted', async ({ client, assert }) => {
    const { browser, subjectId, choose, url, martin } = await setup(client)
    await choose(martin.id)
    assert.isNull(await codeOf(browser, 'DELETE', `/api/subjects/${subjectId}`))
    assert.equal(await codeOf(browser, 'GET', url), 'E_STRUCTURE_NOT_FOUND')
    assert.isNotNull(await Group.first())
  })
})
