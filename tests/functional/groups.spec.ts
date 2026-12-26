import { randomUUID } from 'node:crypto'
import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import HeadTeacher from '#models/head_teacher'
import Level from '#models/level'
import SchoolYear from '#models/school_year'
import EnrolmentService from '#services/enrolment_service'
import { createTeaching, findCourse } from '#tests/helpers/courses'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import { lendRights } from '#tests/helpers/loans'
import { listAccesses } from '#tests/helpers/logs'
import { createPerson } from '#tests/helpers/people'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'

const START = '2026-09-01'
const NEXT = { name: '2027-2028', startsOn: '2027-09-01', endsOn: '2028-08-31' }
const FORMER = { name: '2025-2026', startsOn: '2025-09-01', endsOn: '2026-08-31' }

async function setup(client: ApiClient) {
  const school = await createFamilies()
  const { person, browser } = await signInStaff(client, 'management')
  const spanish = await Group.findByOrFail('name', 'Espagnol 1')
  return { ...school, spanish, manager: person, browser, yearId: school.classB.schoolYearId }
}

test.group('Groups | list', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('counts the pupils, and tells what is missing', async ({ client, assert }) => {
    const { browser, yearId, classB, martin, lea, spanish } = await setup(client)
    await findCourse(classB.id, 'Physique-chimie')
    await HeadTeacher.create({ teacherId: martin.id, groupId: classB.id, startsOn: START })
    await new EnrolmentService().enrol({ pupilId: lea.id, groupId: spanish.id, from: START })

    const { pupils, groups } = await dataOf(browser, 'GET', `/api/years/${yearId}/groups`)
    assert.equal(pupils, 4)
    assert.deepEqual(
      groups.map(({ name }: { name: string }) => name),
      ['1re A', '2de A', '2de B', 'Espagnol 1']
    )
    assert.deepEqual(groups[2], {
      id: classB.id,
      kind: 'class',
      name: '2de B',
      level: { id: classB.levelId, name: 'Seconde' },
      pupils: 2,
      headTeachers: [{ id: martin.id, firstName: 'Claire', lastName: 'Martin' }],
      courses: 2,
      coursesWithoutTeacher: 1,
    })
    assert.equal(groups[3].pupils, 1)
  })

  test('counts the pupils that the person can see', async ({ client, assert }) => {
    const { yearId, classB, spanish, lea, paul } = await setup(client)
    await spanish.merge({ levelId: classB.levelId }).save()
    for (const { id } of [lea, paul]) {
      await new EnrolmentService().enrol({ pupilId: id, groupId: spanish.id, from: START })
    }
    const { browser } = await signInStaff(client, 'school_life', [classB.levelId!])
    const { groups } = await dataOf(browser, 'GET', `/api/years/${yearId}/groups`)
    const shared = groups.find(({ id }: { id: string }) => id === spanish.id)
    assert.equal(shared.pupils, 1)
  })

  test('only shows what each person can see', async ({ client, assert }) => {
    const { yearId, martin, marc, lea, classB } = await setup(client)
    const { browser: cpe } = await signInStaff(client, 'school_life', [classB.levelId!])
    const { browser: admin } = await signInStaff(client, 'admin')
    const former = await SchoolYear.create(FORMER)
    const next = await SchoolYear.create(NEXT)
    for (const { id } of [former, next]) {
      const old = { schoolYearId: id, levelId: classB.levelId, kind: 'class', name: 'X' } as const
      const { id: groupId } = await Group.create(old)
      await createTeaching({ teacherId: martin.id, groupId, subject: 'Maths', startsOn: START })
    }
    const names = async (browser: typeof cpe, id = yearId) => {
      const { groups } = await dataOf(browser, 'GET', `/api/years/${id}/groups`)
      return groups.map(({ name }: { name: string }) => name)
    }
    const teacher = await signInAs(client, martin.id)
    assert.deepEqual(await names(teacher), ['2de B'])
    assert.deepEqual(await names(teacher, former.id), [])
    assert.deepEqual(await names(teacher, next.id), [])
    assert.deepEqual(await names(cpe), ['2de A', '2de B', 'Espagnol 1'])
    assert.deepEqual(await names(cpe, former.id), [])
    assert.deepEqual(await names(cpe, next.id), ['X'])
    assert.deepEqual(await names(admin, former.id), ['X'])
    for (const { id } of [marc, lea]) {
      assert.deepEqual(await names(await signInAs(client, id)), [])
    }
    assert.equal(
      await codeOf(admin, 'GET', `/api/years/${randomUUID()}/groups`),
      'E_STRUCTURE_NOT_FOUND'
    )
  })
})

test.group('Groups | sheet', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('shows the pupils and the courses', async ({ client, assert }) => {
    const { browser, classB, lea, pupilOfMartin, spanish, martin, substitute } = await setup(client)
    const service = new EnrolmentService()
    await service.enrol({ pupilId: lea.id, groupId: spanish.id, from: START })
    await Enrolment.query().where({ pupilId: pupilOfMartin.id }).update({ startsOn: '2026-09-21' })

    const sheet = await dataOf(browser, 'GET', `/api/groups/${classB.id}`)
    assert.containsSubset(sheet, {
      id: classB.id,
      kind: 'class',
      name: '2de B',
      level: { name: 'Seconde' },
      year: { id: classB.schoolYearId, state: 'current' },
      headTeachers: [],
    })
    assert.deepEqual(sheet.pupils, [
      {
        id: lea.id,
        firstName: 'Léa',
        lastName: 'Martin',
        others: [{ id: spanish.id, kind: 'group', name: 'Espagnol 1' }],
        arrivedOn: null,
        leavesOn: null,
      },
      {
        id: pupilOfMartin.id,
        firstName: 'Nina',
        lastName: 'Roussel',
        others: [],
        arrivedOn: '2026-09-21',
        leavesOn: null,
      },
    ])
    assert.lengthOf(sheet.courses, 1)
    const [{ subject, groups, teachers, version, weeklyMinutes }] = sheet.courses
    assert.equal(subject.name, 'Mathématiques')
    assert.deepEqual([version, weeklyMinutes], [1, null])
    assert.deepEqual(groups, [{ id: classB.id, kind: 'class', name: '2de B' }])
    assert.deepEqual(
      teachers.map((row: any) => [row.teacher.id, row.startsOn, row.endsOn]),
      [
        [martin.id, START, '2027-08-31'],
        [substitute.id, '2027-03-03', '2027-03-21'],
      ]
    )

    const { pupils } = await dataOf(browser, 'GET', `/api/groups/${spanish.id}`)
    assert.deepEqual(pupils[0].others, [{ id: classB.id, kind: 'class', name: '2de B' }])
  })

  test('follows the rights, and leaves a line', async ({ client, assert }) => {
    const { classB, classOfPaul, martin, marc } = await setup(client)
    const teacher = await signInAs(client, martin.id)
    await dataOf(teacher, 'GET', `/api/groups/${classB.id}`)
    assert.equal(await codeOf(teacher, 'GET', `/api/groups/${classOfPaul.id}`), 'E_GROUP_NOT_FOUND')
    const father = await signInAs(client, marc.id)
    assert.equal(await codeOf(father, 'GET', `/api/groups/${classB.id}`), 'E_GROUP_NOT_FOUND')
    assert.equal(await codeOf(father, 'GET', `/api/groups/${randomUUID()}`), 'E_GROUP_NOT_FOUND')
    const lines = await listAccesses()
    const seen = lines.map(({ targetId, isRefused }) => [targetId, isRefused])
    assert.deepInclude(seen, [classB.id, false])
    assert.deepInclude(seen, [classOfPaul.id, true])
  })

  test('shows a year to come as it will start', async ({ client, assert }) => {
    const { browser, lea, paul } = await setup(client)
    const { id: schoolYearId } = await SchoolYear.create(NEXT)
    const { id: groupId } = await Group.create({ schoolYearId, kind: 'class', name: '1re B' })
    await new EnrolmentService().enrol({ pupilId: lea.id, groupId, from: NEXT.startsOn })
    await new EnrolmentService().enrol({ pupilId: paul.id, groupId, from: '2027-10-01' })
    const { year, pupils } = await dataOf(browser, 'GET', `/api/groups/${groupId}`)
    assert.equal(year.state, 'upcoming')
    assert.deepEqual(
      pupils.map(({ id }: { id: string }) => id),
      [lea.id]
    )
  })
})

test.group('Groups | changes', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('are made by the management alone', async ({ client, assert }) => {
    const { classB, yearId, martin } = await setup(client)
    const { browser: cpe } = await signInStaff(client, 'school_life')
    const { browser: admin } = await signInStaff(client, 'admin')
    for (const browser of [cpe, admin, await signInAs(client, martin.id)]) {
      const url = `/api/groups/${classB.id}`
      const codes = [
        await codeOf(browser, 'POST', `/api/years/${yearId}/groups`, {}),
        await codeOf(browser, 'PATCH', url, {}),
        await codeOf(browser, 'DELETE', url),
        await codeOf(browser, 'PUT', `${url}/head-teachers`, {}),
      ]
      assert.deepEqual(new Set(codes), new Set(['E_RIGHT_MISSING']))
    }
  })

  test('create, rename and delete a class', async ({ client, assert }) => {
    const { browser, yearId, classB } = await setup(client)
    const level = await Level.create({ name: 'Première', position: 2 })
    const url = `/api/years/${yearId}/groups`
    const input = { kind: 'class', name: ' 1re B ', levelId: level.id }
    const { id } = await dataOf(browser, 'POST', url, input)
    assert.equal(await codeOf(browser, 'POST', url, { ...input, name: '1re B' }), 'E_NAME_TAKEN')
    const lost = { ...input, name: 'X', levelId: randomUUID() }
    assert.equal(await codeOf(browser, 'POST', url, lost), 'E_REFERENCE_NOT_FOUND')

    await dataOf(browser, 'PATCH', `/api/groups/${id}`, { name: '1re C', levelId: classB.levelId })
    const changed = await Group.findOrFail(id)
    assert.deepEqual([changed.name, changed.levelId], ['1re C', classB.levelId])
    await dataOf(browser, 'DELETE', `/api/groups/${id}`)
    assert.isNull(await Group.find(id))
    assert.equal(await codeOf(browser, 'DELETE', `/api/groups/${classB.id}`), 'E_IN_USE')
    const lines = await listAccesses()
    const targets = lines.map(({ action, targetKind, targetId }) => [action, targetKind, targetId])
    assert.deepInclude(targets, ['class.manage', 'group', id])
  })

  test('keep the level of a class with a lent right', async ({ client, assert }) => {
    const { manager, martin, classB, classOfPaul } = await setup(client)
    const level = await Level.create({ name: 'Terminale', position: 3 })
    await lendRights(manager.id, martin.id, 'class.manage')
    const borrower = await signInAs(client, martin.id)
    const url = `/api/groups/${classOfPaul.id}`
    const { levelId } = classOfPaul
    assert.isNull(await codeOf(borrower, 'PATCH', url, { name: '1re Z', levelId }))
    for (const other of [level.id, classB.levelId === levelId ? null : classB.levelId]) {
      assert.equal(await codeOf(borrower, 'PATCH', url, { levelId: other }), 'E_LASTING_GAIN')
    }
  })

  test('choose the head teachers among those who work here', async ({ client, assert }) => {
    const { browser, classB, martin, marc, spanish, manager } = await setup(client)
    const url = `/api/groups/${classB.id}/head-teachers`
    const heads = async () => {
      const { headTeachers } = await dataOf(browser, 'GET', `/api/groups/${classB.id}`)
      return headTeachers.map(({ id }: { id: string }) => id)
    }
    await dataOf(browser, 'PUT', url, { teacherIds: [martin.id, manager.id] })
    assert.sameMembers(await heads(), [martin.id, manager.id])
    await dataOf(browser, 'PUT', url, { teacherIds: [martin.id] })
    assert.deepEqual(await heads(), [martin.id])
    assert.lengthOf(await HeadTeacher.all(), 1)

    await HeadTeacher.query().update({ startsOn: START })
    await dataOf(browser, 'PUT', url, { teacherIds: [] })
    assert.deepEqual(await heads(), [])
    const [former] = await HeadTeacher.all()
    assert.equal(former.endsOn, '2026-09-30')

    const parent = codeOf(browser, 'PUT', url, { teacherIds: [marc.id] })
    assert.equal(await parent, 'E_TEACHER_REFUSED')
    const wrong = `/api/groups/${spanish.id}/head-teachers`
    assert.equal(await codeOf(browser, 'PUT', wrong, { teacherIds: [] }), 'E_GROUP_NOT_FOUND')
  })

  test('stop once the year is over', async ({ client, assert }) => {
    const { browser } = await setup(client)
    const { id: yearId } = await SchoolYear.create(FORMER)
    const old = await Group.create({ schoolYearId: yearId, kind: 'class', name: '3e A' })
    const input = { kind: 'class', name: 'X', levelId: null }
    const codes = [
      await codeOf(browser, 'POST', `/api/years/${yearId}/groups`, input),
      await codeOf(browser, 'PATCH', `/api/groups/${old.id}`, { name: 'X' }),
      await codeOf(browser, 'DELETE', `/api/groups/${old.id}`),
      await codeOf(browser, 'PUT', `/api/groups/${old.id}/head-teachers`, { teacherIds: [] }),
    ]
    assert.deepEqual(new Set(codes), new Set(['E_YEAR_OVER']))
  })

  test('are named in the log', async ({ client, assert }) => {
    const { browser, classB } = await setup(client)
    await dataOf(browser, 'PATCH', `/api/groups/${classB.id}`, { name: '2de Z' })
    const { id } = await dataOf(browser, 'POST', '/api/subjects', { name: 'Latin' })
    const { accesses } = await dataOf(browser, 'GET', '/api/logs/accesses')
    const subject = accesses.find(({ action }: any) => action === 'structure.manage')
    assert.containsSubset(subject, { targetKind: 'structure', targetPerson: null })
    const changed = accesses.find(({ action }: any) => action === 'class.manage')
    assert.equal(changed.targetGroup, '2de Z')
    assert.isString(id)
  })

  test('open a list of pupils without a class', async ({ client, assert }) => {
    const { browser, yearId, lea, spanish, classB } = await setup(client)
    await new EnrolmentService().enrol({ pupilId: lea.id, groupId: spanish.id, from: START })
    await lea.merge({ birthDate: '2011-03-14' }).save()
    const url = `/api/years/${yearId}/unplaced-pupils`
    assert.deepEqual(await dataOf(browser, 'GET', url), [])
    await Enrolment.query().where({ pupilId: lea.id, groupId: classB.id }).delete()
    const expected = {
      id: lea.id,
      firstName: 'Léa',
      lastName: 'Martin',
      birthDate: '2011-03-14',
      formerClass: null,
      groups: ['Espagnol 1'],
    }
    assert.deepEqual(await dataOf(browser, 'GET', url), [expected])
    const teacher = await createPerson('Other')
    await createTeaching({
      teacherId: teacher.id,
      groupId: classB.id,
      subject: 'Arts',
      startsOn: START,
    })
    assert.equal(await codeOf(await signInAs(client, teacher.id), 'GET', url), 'E_RIGHT_MISSING')
  })
})

test.group('Groups | dates of the year', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('move with their links', async ({ client, assert }) => {
    const { browser, yearId, lea, paul } = await setup(client)
    await Enrolment.query().where({ pupilId: paul.id }).update({ endsOn: '2026-12-18' })
    const url = `/api/years/${yearId}`
    const endOf = async (pupilId: string) => {
      const { endsOn } = await Enrolment.findByOrFail('pupilId', pupilId)
      return endsOn
    }
    await dataOf(browser, 'PATCH', url, { endsOn: '2027-07-10' })
    assert.deepEqual([await endOf(lea.id), await endOf(paul.id)], ['2027-07-10', '2026-12-18'])
    await dataOf(browser, 'PATCH', url, { endsOn: '2027-08-31' })
    assert.equal(await endOf(lea.id), '2027-08-31')
    assert.equal(await codeOf(browser, 'PATCH', url, { endsOn: '2026-12-01' }), 'E_OUT_OF_YEAR')
    assert.equal(await endOf(lea.id), '2027-08-31')
  })

  test('do not move with a lent right', async ({ client, assert }) => {
    const { yearId, manager, martin } = await setup(client)
    await lendRights(manager.id, martin.id, 'structure.manage')
    const borrower = await signInAs(client, martin.id)
    const url = `/api/years/${yearId}`
    const year = await SchoolYear.findOrFail(yearId)
    assert.isNull(await codeOf(borrower, 'PATCH', url, { name: 'Année', endsOn: year.endsOn }))
    assert.equal(await codeOf(borrower, 'PATCH', url, { endsOn: '2027-09-30' }), 'E_LASTING_GAIN')
  })
})
