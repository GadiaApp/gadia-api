import { randomUUID } from 'node:crypto'
import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Account from '#models/account'
import Course from '#models/course'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import Level from '#models/level'
import SchoolYear from '#models/school_year'
import SecurityEvent from '#models/security_event'
import Session from '#models/session'
import Teaching from '#models/teaching'
import type { TestBrowser } from '#tests/helpers/browser'
import { findCourse, findSubject } from '#tests/helpers/courses'
import { addGuardian, createFamilies, signInStaff } from '#tests/helpers/family'
import { lendRights } from '#tests/helpers/loans'
import { listAccesses, listEvents } from '#tests/helpers/logs'
import { createPerson } from '#tests/helpers/people'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'

const START = '2026-09-01'
const TODAY = '2026-10-01'

async function setup(client: ApiClient) {
  const school = await createFamilies()
  const { person, browser } = await signInStaff(client, 'management')
  const classA = await Group.findByOrFail('name', '2de A')
  const { id: subjectId } = await findSubject('EPS')
  const yearId = school.classB.schoolYearId
  const create = (body: object) =>
    dataOf(browser, 'POST', `/api/years/${yearId}/courses`, {
      subjectId,
      groupIds: [],
      teachers: [],
      ...body,
    })
  const read = (id: string) => dataOf(browser, 'GET', `/api/courses/${id}`)
  return { ...school, classA, manager: person, browser, subjectId, yearId, create, read }
}

async function isSignedIn(browser: TestBrowser) {
  const response = await browser.send('GET', '/api/auth/session')
  return response.status() === 200
}

test.group('Courses', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('exist without anybody to teach them', async ({ client, assert }) => {
    const { browser, yearId, classA, classB, create, read } = await setup(client)
    const { id } = await create({ groupIds: [classA.id, classB.id], weeklyMinutes: 120 })
    const course = await read(id)
    assert.containsSubset(course, { id, weeklyMinutes: 120, version: 1, teachers: [] })
    assert.equal(course.subject.name, 'EPS')
    assert.sameMembers(
      course.groups.map(({ name }: { name: string }) => name),
      ['2de A', '2de B']
    )
    const all = await dataOf(browser, 'GET', `/api/years/${yearId}/courses`)
    assert.sameMembers(
      all.map(({ subject }: any) => subject.name),
      ['EPS', 'Mathématiques']
    )
  })

  test('take a teacher, a substitute and other groups', async ({ client, assert }) => {
    const { browser, classA, classB, martin, substitute, create, read, subjectId } =
      await setup(client)
    const { id } = await create({ groupIds: [classB.id], teachers: [{ teacherId: martin.id }] })
    const { teachers } = await read(id)
    assert.containsSubset(teachers, [{ teacher: { id: martin.id }, startsOn: START, endsOn: null }])
    const period = { startsOn: '2027-03-03', endsOn: '2027-03-21' }
    const change = {
      version: 1,
      subjectId,
      groupIds: [classA.id],
      weeklyMinutes: 90,
      teachers: [
        { id: teachers[0].id, teacherId: martin.id },
        { teacherId: substitute.id, ...period },
      ],
    }
    await dataOf(browser, 'PUT', `/api/courses/${id}`, change)
    const after = await read(id)
    assert.deepEqual([after.version, after.weeklyMinutes], [2, 90])
    assert.deepEqual(
      after.groups.map(({ name }: { name: string }) => name),
      ['2de A']
    )
    assert.equal(after.teachers[0].id, teachers[0].id)
    assert.containsSubset(after.teachers[1], { teacher: { id: substitute.id }, ...period })
  })

  test('tell who has changed them in the meantime', async ({ client, assert }) => {
    const { browser, create, read, subjectId, manager } = await setup(client)
    const { id } = await create({})
    const change = { version: 1, subjectId, groupIds: [], teachers: [] }
    assert.isNull(await codeOf(browser, 'PUT', `/api/courses/${id}`, change))
    const late = await codeOf(browser, 'PUT', `/api/courses/${id}`, change)
    assert.equal(late, 'E_CHANGED_MEANWHILE')
    const { changedBy } = await read(id)
    assert.equal(changedBy.id, manager.id)
  })

  test('stop giving their pupils when a teacher leaves', async ({ client, assert }) => {
    const { browser, classB, martin, subjectId } = await setup(client)
    const { id } = await findCourse(classB.id, 'Mathématiques')
    const change = { version: 1, subjectId, groupIds: [classB.id], teachers: [] }
    const teacher = await signInAs(client, martin.id)
    const url = `/api/groups/${classB.id}`
    assert.isNull(await codeOf(teacher, 'GET', url))
    await dataOf(browser, 'PUT', `/api/courses/${id}`, change)
    assert.equal(await codeOf(teacher, 'GET', url), 'E_GROUP_NOT_FOUND')
    const rows = await Teaching.all()
    assert.deepEqual(
      rows.map(({ endsOn }) => endsOn),
      ['2026-09-30']
    )
    const events = await listEvents()
    assert.lengthOf(
      events.filter(({ kind }) => kind === 'teaching_ended'),
      2
    )
  })

  test('refuse wrong dates, groups and links', async ({ client, assert }) => {
    const { browser, yearId, subjectId, classB, martin, substitute } = await setup(client)
    const next = await SchoolYear.create({
      name: '2027-2028',
      startsOn: '2027-09-01',
      endsOn: '2028-08-31',
    })
    const later = await Group.create({ schoolYearId: next.id, kind: 'class', name: '1re B' })
    const other = await Teaching.query().where({ teacherId: martin.id }).firstOrFail()
    const base = { subjectId, groupIds: [classB.id], teachers: [] }
    const teach = (...teachers: object[]) => ({ ...base, teachers })
    const teacherId = martin.id
    const wrong = [
      [{ ...base, groupIds: [later.id] }, 'E_REFERENCE_NOT_FOUND'],
      [{ ...base, subjectId: randomUUID() }, 'E_REFERENCE_NOT_FOUND'],
      [{ ...base, weeklyMinutes: 0 }, 'VALIDATION_ERROR'],
      [teach({ teacherId, startsOn: '2026-08-31' }), 'E_OUT_OF_YEAR'],
      [teach({ teacherId, startsOn: TODAY, endsOn: START }), 'E_INVALID_PERIOD'],
      [teach({ teacherId }, { teacherId, startsOn: TODAY }), 'E_TEACHING_OVERLAP'],
      [teach({ id: other.id, teacherId }), 'E_REFERENCE_NOT_FOUND'],
      [teach({ teacherId: randomUUID() }), 'E_TEACHER_REFUSED'],
    ] as const
    const before = await Teaching.all()
    for (const [body, code] of wrong) {
      assert.equal(await codeOf(browser, 'POST', `/api/years/${yearId}/courses`, body), code, code)
    }
    const { id } = await findCourse(classB.id, 'Mathématiques')
    const swapped = {
      ...teach({ id: other.id, teacherId: substitute.id, startsOn: START }),
      version: 1,
    }
    assert.equal(
      await codeOf(browser, 'PUT', `/api/courses/${id}`, swapped),
      'E_REFERENCE_NOT_FOUND'
    )
    const after = await Teaching.all()
    assert.equal(after.length, before.length)
    assert.lengthOf(await Course.all(), 1)
  })

  test('are deleted when nobody has taught them yet', async ({ client, assert }) => {
    const { browser, classB } = await setup(client)
    const { id } = await findCourse(classB.id, 'Mathématiques')
    const url = `/api/courses/${id}`
    assert.equal(await codeOf(browser, 'DELETE', url), 'E_IN_USE')
    assert.lengthOf(await Teaching.all(), 2)
    await Teaching.query().update({ startsOn: TODAY })
    await dataOf(browser, 'DELETE', url)
    assert.isEmpty(await Teaching.all())
    assert.equal(await codeOf(browser, 'GET', url), 'E_STRUCTURE_NOT_FOUND')
  })

  test('tell in the log who gets which groups, and when', async ({ client, assert }) => {
    const { browser, classA, classB, martin, create, read, subjectId } = await setup(client)
    const { id } = await create({ groupIds: [classB.id], teachers: [{ teacherId: martin.id }] })
    const { teachers } = await read(id)
    const kept = { id: teachers[0].id, teacherId: martin.id }
    const change = (version: number, groupIds: string[], teacher: object) =>
      dataOf(browser, 'PUT', `/api/courses/${id}`, {
        version,
        subjectId,
        groupIds,
        teachers: [teacher],
      })
    await change(1, [classB.id], kept)
    await change(2, [classA.id, classB.id], kept)
    await change(3, [classB.id], { ...kept, endsOn: '2026-12-18' })
    await change(4, [classB.id], kept)
    const events = await SecurityEvent.query().where({ personId: martin.id }).orderBy('createdAt')
    assert.deepEqual(
      events
        .filter(({ kind }) => kind.startsWith('teaching'))
        .map(({ kind, detail }) => [kind, detail]),
      [
        ['teaching_given', `EPS | 2de B | ${START} / 2027-08-31`],
        ['teaching_changed', `EPS | 2de A, 2de B | ${START} / 2027-08-31`],
        ['teaching_changed', `EPS | 2de B | ${START} / 2026-12-18`],
      ]
    )
    const { teachers: after } = await read(id)
    assert.equal(after[0].endsOn, '2026-12-18')
    const { accesses } = await dataOf(browser, 'GET', '/api/logs/accesses')
    const line = accesses.find(({ targetKind }: any) => targetKind === 'course')
    assert.equal(line.targetCourse, 'EPS')
  })

  test('never change in a year that is over', async ({ client, assert }) => {
    const { browser, subjectId } = await setup(client)
    const { id: yearId } = await SchoolYear.create({
      name: '2025-2026',
      startsOn: '2025-09-01',
      endsOn: '2026-08-31',
    })
    const { id } = await Course.create({ schoolYearId: yearId, subjectId })
    const body = { version: 1, subjectId, groupIds: [], teachers: [] }
    const codes = [
      await codeOf(browser, 'POST', `/api/years/${yearId}/courses`, body),
      await codeOf(browser, 'PUT', `/api/courses/${id}`, body),
      await codeOf(browser, 'DELETE', `/api/courses/${id}`),
    ]
    assert.deepEqual(new Set(codes), new Set(['E_YEAR_OVER']))
  })
})

test.group('Courses | teachers', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('start with a new password, unless they already work here', async ({ client, assert }) => {
    const { create, classB, marc, martin } = await setup(client)
    const father = await signInAs(client, marc.id)
    const teacher = await signInAs(client, martin.id)
    const teachers = [{ teacherId: marc.id }, { teacherId: martin.id }]
    await create({ groupIds: [classB.id], teachers })
    assert.isFalse(await isSignedIn(father))
    assert.isTrue(await isSignedIn(teacher))
    const { status, passwordHash } = await Account.findByOrFail('personId', marc.id)
    assert.deepEqual([status, passwordHash], ['pending', null])
    const events = await listEvents()
    assert.lengthOf(
      events.filter(({ kind }) => kind === 'teaching_given'),
      2
    )
  })

  test('ask for a recent proof when they are new', async ({ client, assert }) => {
    const { browser, yearId, subjectId, marc, martin } = await setup(client)
    await Session.query().update({ provedAt: null })
    const url = `/api/years/${yearId}/courses`
    const teach = (teacherId: string) =>
      codeOf(browser, 'POST', url, { subjectId, groupIds: [], teachers: [{ teacherId }] })
    assert.isNull(await teach(martin.id))
    assert.equal(await teach(marc.id), 'E_PROOF_REQUIRED')
    assert.lengthOf(await Teaching.query().where({ teacherId: marc.id }), 0)
  })

  test('are staff, newcomers or known guardians, never pupils', async ({ client, assert }) => {
    const { browser, martin, marc, lea, manager } = await setup(client)
    const newcomer = await createPerson('Enzo', 'Rey')
    const found = async (search = '') => {
      const list = await dataOf(browser, 'GET', `/api/teachers?search=${encodeURI(search)}`)
      return new Map(list.map((row: any) => [row.id, row]))
    }
    assert.deepEqual(await found('enzo').then((rows) => rows.get(newcomer.id)), {
      id: newcomer.id,
      firstName: 'Enzo',
      lastName: 'Rey',
      subjects: [],
      isNew: true,
      origin: null,
    })
    const family = await found('martin')
    assert.containsSubset(family.get(martin.id), {
      subjects: ['Mathématiques'],
      isNew: false,
      origin: null,
    })
    assert.containsSubset(family.get(marc.id), { isNew: true, origin: 'guardian' })
    assert.isFalse(family.has(lea.id))
    const staff = await found('staff')
    assert.isTrue(staff.has(manager.id))

    const { schoolYearId } = await Group.findByOrFail('name', '2de B')
    const { id: subjectId } = await findSubject('EPS')
    const body = { subjectId, groupIds: [], teachers: [{ teacherId: lea.id }] }
    const url = `/api/years/${schoolYearId}/courses`
    assert.equal(await codeOf(browser, 'POST', url, body), 'E_TEACHER_REFUSED')
  })

  test('are known as former pupils when they were', async ({ client, assert }) => {
    const { browser, lea } = await setup(client)
    const find = async () => {
      const list = await dataOf(browser, 'GET', '/api/teachers?search=martin')
      return list.find(({ id }: { id: string }) => id === lea.id)
    }
    assert.isUndefined(await find())
    await Enrolment.query().where({ pupilId: lea.id }).update({ endsOn: '2026-09-15' })
    assert.containsSubset(await find(), { isNew: true, origin: 'former_pupil' })
  })

  test('cannot give themselves pupils with a lent right', async ({ client, assert }) => {
    const { manager, martin, substitute, classA, classB, yearId, subjectId } = await setup(client)
    await lendRights(manager.id, martin.id, 'class.manage')
    const borrower = await signInAs(client, martin.id)
    const url = `/api/years/${yearId}/courses`
    const body = { subjectId, groupIds: [classA.id] }
    const teach = (teacherId: string) =>
      codeOf(borrower, 'POST', url, { ...body, teachers: [{ teacherId }] })
    assert.equal(await teach(martin.id), 'E_LASTING_GAIN')
    assert.isNull(await teach(substitute.id))

    const { id } = await findCourse(classB.id, 'Mathématiques')
    const { teachers } = await dataOf(borrower, 'GET', `/api/courses/${id}`)
    const kept = teachers.map(({ teacher, ...row }: any) => ({ ...row, teacherId: teacher.id }))
    const wider = { version: 1, subjectId, groupIds: [classA.id, classB.id], teachers: kept }
    for (const change of [wider, { ...wider, teachers: [] }]) {
      assert.equal(await codeOf(borrower, 'PUT', `/api/courses/${id}`, change), 'E_LASTING_GAIN')
    }
    assert.equal(await codeOf(borrower, 'DELETE', `/api/courses/${id}`), 'E_LASTING_GAIN')
    const lines = await listAccesses()
    const refused = lines.filter(({ isRefused }) => isRefused)
    assert.deepEqual(
      refused.map(({ targetKind, targetId }) => [targetKind, targetId]),
      [
        ['course', null],
        ['course', id],
        ['course', id],
        ['course', id],
      ]
    )
  })

  test('become new again when a former link is opened once more', async ({ client, assert }) => {
    const { browser, create, read, subjectId, marc } = await setup(client)
    const { id } = await create({ teachers: [{ teacherId: marc.id }] })
    await Teaching.query().where({ courseId: id }).update({ endsOn: '2026-09-30' })
    const father = await signInAs(client, marc.id)
    const { teachers } = await read(id)
    const reopened = [{ id: teachers[0].id, teacherId: marc.id, endsOn: null }]
    const change = { version: 1, subjectId, groupIds: [], teachers: reopened }
    await dataOf(browser, 'PUT', `/api/courses/${id}`, change)
    const { status, passwordHash } = await Account.findByOrFail('personId', marc.id)
    assert.deepEqual([status, passwordHash], ['pending', null])
    assert.isFalse(await isSignedIn(father))
  })

  test('are followed when a group has the name of a class', async ({ client, assert }) => {
    const { browser, manager, classB, marc, subjectId, yearId, lea } = await setup(client)
    const { id: courseId } = await Course.create({ schoolYearId: yearId, subjectId })
    await Teaching.create({ courseId, teacherId: marc.id, startsOn: START })
    const input = { schoolYearId: yearId, kind: 'group', name: classB.name } as const
    const twin = await Group.create(input)
    const { teachers } = await dataOf(browser, 'GET', `/api/courses/${courseId}`)
    const change = (version: number, groupId: string) =>
      codeOf(browser, 'PUT', `/api/courses/${courseId}`, {
        version,
        subjectId,
        groupIds: [groupId],
        teachers: [{ id: teachers[0].id, teacherId: marc.id }],
      })
    assert.isNull(await change(1, twin.id))
    await addGuardian(manager, lea)
    assert.equal(await change(2, classB.id), 'E_OWN_FAMILY')
  })

  test('are chosen by a colleague within a family', async ({ client, assert }) => {
    const { browser, manager, yearId, subjectId, marc, substitute, lea } = await setup(client)
    await addGuardian(manager, lea)
    const father = await signInAs(client, marc.id)
    const url = `/api/years/${yearId}/courses`
    const teach = (teacherId: string) =>
      codeOf(browser, 'POST', url, { subjectId, groupIds: [], teachers: [{ teacherId }] })
    assert.equal(await teach(marc.id), 'E_OWN_FAMILY')
    assert.isTrue(await isSignedIn(father))
    assert.isNull(await teach(substitute.id))
    assert.isNull(await teach(manager.id))
    const lines = await listAccesses()
    const refusal = lines.find(({ isRefused }) => isRefused)
    assert.containsSubset(refusal, { targetKind: 'person', targetId: marc.id })
  })

  test('are listed to those who manage the classes only', async ({ client, assert }) => {
    const { martin } = await setup(client)
    const teacher = await signInAs(client, martin.id)
    assert.equal(await codeOf(teacher, 'GET', '/api/teachers'), 'E_RIGHT_MISSING')
  })

  test('take the hours of their level at once', async ({ client, assert }) => {
    const { browser, manager, classA, classB, yearId, subjectId, create, read } =
      await setup(client)
    const [first, second] = await Level.createMany([
      { name: 'Niveau 1', position: 91 },
      { name: 'Niveau 2', position: 92 },
    ])
    const classC = await Group.create({
      schoolYearId: yearId,
      kind: 'class',
      name: '2de Z',
      levelId: second.id,
    })
    await classA.merge({ levelId: first.id }).save()
    await classB.merge({ levelId: first.id }).save()
    const minutesOf = async (id: string) => {
      const { weeklyMinutes } = await read(id)
      return weeklyMinutes
    }
    const own = await create({ groupIds: [classA.id] })
    const same = await create({ groupIds: [classB.id], weeklyMinutes: 180 })
    const elsewhere = await create({ groupIds: [classC.id], weeklyMinutes: 60 })
    const shared = await create({ groupIds: [classB.id, classC.id], weeklyMinutes: 60 })
    const empty = await create({ weeklyMinutes: 60 })

    const url = `/api/years/${yearId}/course-hours`
    const hours = [{ subjectId, levelId: first.id, weeklyMinutes: 180 }]
    assert.deepEqual(await dataOf(browser, 'PUT', url, { hours }), { changed: 1 })
    const after = await read(own.id)
    assert.deepEqual([after.weeklyMinutes, after.version], [180, 2])
    assert.equal(after.changedBy.id, manager.id)
    const untouched = await read(same.id)
    assert.equal(untouched.version, 1)
    for (const { id } of [elsewhere, shared, empty]) {
      assert.equal(await minutesOf(id), 60)
    }
    const maths = await findCourse(classB.id, 'Mathématiques')
    assert.isNull(await minutesOf(maths.id))

    const none = [{ subjectId, levelId: first.id, weeklyMinutes: null }]
    assert.deepEqual(await dataOf(browser, 'PUT', url, { hours: none }), { changed: 2 })
    assert.isNull(await minutesOf(own.id))
  })

  test('refuse the hours of a level that make no sense', async ({ client, assert }) => {
    const { browser, yearId, subjectId } = await setup(client)
    const levelId = randomUUID()
    const url = `/api/years/${yearId}/course-hours`
    const send = (hours: object[], address = url) => codeOf(browser, 'PUT', address, { hours })
    assert.equal(await send([]), 'VALIDATION_ERROR')
    assert.equal(await send([{ subjectId, levelId, weeklyMinutes: 0 }]), 'VALIDATION_ERROR')
    const twice = { subjectId, levelId, weeklyMinutes: 60 }
    assert.equal(await send([twice, twice]), 'VALIDATION_ERROR')
    const over = await SchoolYear.create({
      name: '2024-2025',
      startsOn: '2024-09-01',
      endsOn: '2025-08-31',
    })
    assert.equal(await send([twice], `/api/years/${over.id}/course-hours`), 'E_YEAR_OVER')
    const { browser: colleague } = await signInStaff(client, 'school_life')
    assert.equal(await codeOf(colleague, 'PUT', url, { hours: [twice] }), 'E_RIGHT_MISSING')
  })
})
