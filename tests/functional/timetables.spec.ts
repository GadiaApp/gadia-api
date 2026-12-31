import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Course from '#models/course'
import Group from '#models/group'
import Lesson from '#models/lesson'
import Room from '#models/room'
import RoomType from '#models/room_type'
import SchoolYear from '#models/school_year'
import Site from '#models/site'
import Teaching from '#models/teaching'
import Timetable from '#models/timetable'
import { createTeaching, findCourse } from '#tests/helpers/courses'
import { createRoom } from '#tests/helpers/days'
import { signInStaff } from '#tests/helpers/family'
import { lendRights } from '#tests/helpers/loans'
import { listAccesses } from '#tests/helpers/logs'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'
import { createDraft, createNextYear, HOUR, placeLesson } from '#tests/helpers/timetables'

test.group('Timetables', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('start as drafts that cover the year', async ({ client, assert }) => {
    const { browser, year, id, url, split } = await createDraft(client)
    await split([{ ...HOUR, count: 2 }])
    const [first] = await dataOf(browser, 'GET', `${year}/timetables`)
    assert.deepEqual(first, {
      id,
      name: 'Rentrée',
      startsOn: '2026-09-01',
      endsOn: '2027-08-31',
      state: 'draft',
      version: 1,
      publishedAt: null,
      publishedBy: null,
      lessonCount: 2,
      unplacedCount: 2,
    })
    const create = (body: object) => codeOf(browser, 'POST', `${year}/timetables`, body)
    assert.equal(await create({ name: 'RENTRÉE' }), 'E_NAME_TAKEN')
    assert.equal(await create({ name: 'Other', endsOn: '2027-09-01' }), 'E_OUT_OF_YEAR')

    const change = { version: 1, name: 'Automne', endsOn: '2026-12-31' }
    assert.isNull(await codeOf(browser, 'PATCH', url, change))
    assert.equal(await codeOf(browser, 'PATCH', url, change), 'E_CHANGED_MEANWHILE')
    const [after] = await dataOf(browser, 'GET', `${year}/timetables`)
    assert.containsSubset(after, { name: 'Automne', endsOn: '2026-12-31', version: 2 })
  })

  test('are copied without staying linked', async ({ client, assert }) => {
    const { browser, year, id, split, read, list, martin, classB } = await createDraft(client)
    await split([{ ...HOUR, count: 2 }])
    const [lesson] = await list()
    const own = { teacherIds: [], groupIds: [classB.id] }
    await dataOf(browser, 'PATCH', `/api/lessons/${lesson.id}`, { version: 1, ...own })
    await placeLesson(lesson.id, 480, 535)
    const before = await read()

    const body = { name: 'Copie', fromId: id }
    const { id: copyId } = await dataOf(browser, 'POST', `${year}/timetables`, body)
    const { lessons } = await read(copyId)
    assert.lengthOf(lessons, 2)
    const copied = lessons.find(({ weekday }: any) => weekday === 1)
    assert.containsSubset(copied, { ...own, startMinute: 480, isLocked: true, version: 1 })
    assert.notEqual(copied.id, lesson.id)
    const change = {
      version: 1,
      slotCount: 2,
      isLocked: false,
      teacherIds: [martin.id],
      groupIds: null,
    }
    await dataOf(browser, 'PATCH', `/api/lessons/${copied.id}`, change)
    assert.deepEqual(await list(), before.lessons)

    const next = await createNextYear()
    const other = `/api/years/${next.id}/timetables`
    assert.equal(await codeOf(browser, 'POST', other, body), 'E_REFERENCE_NOT_FOUND')
  })

  test('are copied without their places when only the lessons are wanted', async ({
    client,
    assert,
  }) => {
    const { browser, year, id, split, read, list } = await createDraft(client)
    await split([{ ...HOUR, count: 2 }])
    const [lesson, other] = await list()
    const room = await createRoom('B204')
    const values = { version: 1, slotCount: 2, roomIds: [room.id] }
    await dataOf(browser, 'PATCH', `/api/lessons/${lesson.id}`, values)
    await placeLesson(lesson.id, 480, 590)
    await dataOf(browser, 'POST', `/api/timetables/${id}/links`, {
      kind: 'same_day',
      isRequired: true,
      lessonIds: [lesson.id, other.id],
    })
    const before = await read()

    const body = { name: 'Copie', fromId: id, keepsPlaces: false }
    const { id: copyId } = await dataOf(browser, 'POST', `${year}/timetables`, body)
    const copy = await read(copyId)
    assert.lengthOf(copy.lessons, 2)
    for (const one of copy.lessons) {
      assert.containsSubset(one, {
        ...{ weekday: null, startMinute: null, endMinute: null, isLocked: false },
        ...{ roomIds: [], version: 1 },
      })
    }
    assert.sameMembers(
      copy.lessons.map(({ slotCount }: any) => slotCount),
      before.lessons.map(({ slotCount }: any) => slotCount)
    )
    assert.lengthOf(copy.links, 1)
    assert.deepEqual(await read(), before)
  })

  test('only change while they are drafts', async ({ client, assert }) => {
    const { browser, id, url, split, list } = await createDraft(client)
    await split([HOUR])
    const [lesson] = await list()
    const attempts = () =>
      Promise.all([
        codeOf(browser, 'PATCH', url, { version: 1, name: 'Other' }),
        codeOf(browser, 'DELETE', url),
        split([HOUR]),
        codeOf(browser, 'PATCH', `/api/lessons/${lesson.id}`, { version: 1, weeks: 'a' }),
        codeOf(browser, 'POST', `${url}/lessons/remove`, { ids: [lesson.id] }),
      ])
    for (const state of ['published', 'archived'] as const) {
      await Timetable.query().where({ id }).update({ state })
      assert.deepEqual([...new Set(await attempts())], ['E_NOT_DRAFT'])
    }
    await Timetable.query().where({ id }).update({ state: 'draft' })
    assert.isNull(await codeOf(browser, 'DELETE', url))
    assert.isNull(await Lesson.first())
  })

  test('follow the first and last days of the year', async ({ client, assert }) => {
    const { browser, year, id } = await createDraft(client)
    const short = { name: 'Automne', endsOn: '2026-12-31' }
    const { id: shortId } = await dataOf(browser, 'POST', `${year}/timetables`, short)
    await dataOf(browser, 'PATCH', year, { startsOn: '2026-09-02', endsOn: '2027-07-31' })
    const whole = await Timetable.findOrFail(id)
    assert.deepEqual([whole.startsOn, whole.endsOn], ['2026-09-02', '2027-07-31'])
    const autumn = await Timetable.findOrFail(shortId)
    assert.deepEqual([autumn.startsOn, autumn.endsOn], ['2026-09-02', '2026-12-31'])
    const cut = { endsOn: '2026-11-30' }
    assert.equal(await codeOf(browser, 'PATCH', year, cut), 'E_OUT_OF_YEAR')
  })

  test('stay as they were once the year is over', async ({ client, assert }) => {
    const { browser, year, url, split } = await createDraft(client)
    await SchoolYear.query().update({ endsOn: '2026-09-30' })
    const codes = [
      await codeOf(browser, 'PATCH', url, { version: 1, name: 'Other' }),
      await codeOf(browser, 'DELETE', url),
      await split([HOUR]),
      await codeOf(browser, 'POST', `${year}/timetables`, { name: 'Other' }),
      await codeOf(browser, 'PUT', `${year}/slots`, { version: 2, slots: [] }),
      await codeOf(browser, 'PUT', `${year}/weeks`, { version: 1, weeks: [] }),
    ]
    assert.deepEqual([...new Set(codes)], ['E_YEAR_OVER'])
  })

  test('are closed to everybody but the management', async ({ client, assert }) => {
    const { year, url, martin, marc, lea } = await createDraft(client)
    const browsers = [
      await signInAs(client, martin.id),
      await signInAs(client, marc.id),
      await signInAs(client, lea.id),
    ]
    for (const role of ['supervisor', 'school_life', 'admin'] as const) {
      const { browser } = await signInStaff(client, role)
      browsers.push(browser)
    }
    for (const browser of browsers) {
      assert.equal(await codeOf(browser, 'GET', `${url}/lessons`), 'E_RIGHT_MISSING')
      assert.equal(await codeOf(browser, 'GET', `${year}/timetables`), 'E_RIGHT_MISSING')
    }
  })

  test('are lent without any pupil', async ({ client, assert }) => {
    const { manager, remi, classB, yearId, year, url, lea } = await createDraft(client)
    const empty = await Group.create({ schoolYearId: yearId, kind: 'group', name: 'Chorale' })
    const teaching = { groupId: empty.id, subject: 'Musique', startsOn: '2026-09-01' }
    await createTeaching({ ...teaching, teacherId: remi.id })
    await lendRights(manager.id, remi.id, 'timetable.build')
    const browser = await signInAs(client, remi.id)
    const { courses } = await dataOf(browser, 'GET', `${url}/lessons`)
    assert.lengthOf(courses, 2)
    assert.notInclude(JSON.stringify(courses), lea.id)
    const pupils = [
      `/api/groups/${classB.id}`,
      `/api/pupils/${lea.id}`,
      `${year}/courses`,
      '/api/people?type=pupil',
    ]
    for (const address of pupils) assert.isNotNull(await codeOf(browser, 'GET', address), address)
    assert.isNull(await codeOf(browser, 'POST', `${year}/timetables`, { name: 'Prêt' }))
    const lines = await listAccesses()
    const own = lines.filter(({ personId }) => personId === remi.id)
    const [change] = own.filter(({ action }) => action === 'timetable.build')
    assert.containsSubset(change, { targetKind: 'timetable' })
    assert.lengthOf(
      own.filter(({ action }) => action === 'timetable.build'),
      1
    )
  })
})

test.group('Lessons', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('count half when they take place every other week', async ({ client, assert }) => {
    const { split, read } = await createDraft(client)
    const remaining = () => read().then(({ courses }) => courses[0].remainingMinutes)
    assert.equal(await remaining(), 240)
    await split([
      { ...HOUR, count: 3 },
      { ...HOUR, weeks: 'a' },
      { ...HOUR, weeks: 'b' },
    ])
    assert.equal(await remaining(), 0)
    await split([{ ...HOUR, weeks: 'either', countedMinutes: 55 }])
    assert.equal(await remaining(), -27.5)
    await Course.query().update({ weeklyMinutes: null })
    assert.isNull(await remaining())
  })

  test('are made for several courses, or for none', async ({ client, assert }) => {
    const { split, read, list, course, classB, classOfPaul } = await createDraft(client)
    const other = await findCourse(classOfPaul.id, 'EPS')
    const next = await createNextYear()
    const { subjectId } = other
    const foreign = await Course.create({ schoolYearId: next.id, subjectId })
    const lessons = [
      { ...HOUR, count: 2 },
      { ...HOUR, slotCount: 2, countedMinutes: 120 },
    ]
    assert.equal(await split(lessons, [course.id, foreign.id]), 'E_REFERENCE_NOT_FOUND')
    assert.isEmpty(await list())
    assert.isNull(await split(lessons, [course.id, other.id]))
    const after = await read()
    assert.lengthOf(after.lessons, 6)
    assert.lengthOf(after.courses, 2)
    assert.isTrue(after.lessons.every(({ teacherIds, weekday }: any) => !teacherIds && !weekday))
    assert.include(JSON.stringify(after.courses), classB.id)
    assert.equal(await split(lessons, []), 'VALIDATION_ERROR')
  })

  test('take the place of the former ones, unless one is locked', async ({ client, assert }) => {
    const { browser, url, split, list, course } = await createDraft(client)
    await split([{ ...HOUR, count: 4 }])
    const former = await list()
    const replace = (isReplacing: boolean) =>
      codeOf(browser, 'POST', `${url}/lessons`, {
        courseIds: [course.id],
        lessons: [{ ...HOUR, count: 2, slotCount: 2, countedMinutes: 120 }],
        isReplacing,
      })
    assert.isNull(await replace(true))
    const lessons = await list()
    assert.lengthOf(lessons, 2)
    assert.isTrue(lessons.every(({ slotCount }: any) => slotCount === 2))
    assert.notInclude(
      former.map(({ id }: any) => id),
      lessons[0].id
    )

    await Lesson.query()
      .where('id', lessons[0].id)
      .update({ weekday: 1, start_minute: 480, end_minute: 590, is_locked: true })
    assert.equal(await replace(true), 'E_LESSON_LOCKED')
    assert.isNull(await replace(false))
    assert.lengthOf(await list(), 4)
  })

  test('refuse a change made from a former version', async ({ client, assert }) => {
    const { browser, split, list } = await createDraft(client)
    await split([HOUR])
    const [{ id }] = await list()
    const change = (body: object) =>
      codeOf(browser, 'PATCH', `/api/lessons/${id}`, { version: 1, ...body })
    assert.isNull(await change({ weeks: 'a' }))
    assert.equal(await change({ weeks: 'b' }), 'E_CHANGED_MEANWHILE')
    const [lesson] = await list()
    assert.containsSubset(lesson, { weeks: 'a', version: 2 })
  })

  test('go back to be placed when their length changes', async ({ client, assert }) => {
    const { browser, split, list } = await createDraft(client)
    await split([HOUR])
    const [{ id }] = await list()
    await placeLesson(id, 480, 535)
    const change = (body: object) => dataOf(browser, 'PATCH', `/api/lessons/${id}`, body)
    assert.deepEqual(await change({ version: 1, slotCount: 1, weeks: 'a' }), { isUnplaced: false })
    const longer = { version: 2, slotCount: 2, countedMinutes: 120 }
    const locked = await codeOf(browser, 'PATCH', `/api/lessons/${id}`, longer)
    assert.equal(locked, 'E_LESSON_LOCKED')
    assert.deepEqual(await change({ ...longer, isLocked: false }), { isUnplaced: true })
    const [lesson] = await list()
    assert.containsSubset(lesson, { slotCount: 2, weekday: null, isLocked: false })
  })

  test('only take the teachers of their course', async ({ client, assert }) => {
    const { browser, split, read, list, martin, substitute, remi, lea } = await createDraft(client)
    await split([HOUR])
    const [{ id }] = await list()
    let version = 1
    const choose = async (teacherIds: string[] | null) => {
      const body = { version, teacherIds }
      const code = await codeOf(browser, 'PATCH', `/api/lessons/${id}`, body)
      if (!code) version++
      return code
    }
    const shown = () => read().then(({ lessons }) => lessons[0].teacherIds)
    for (const person of [remi, lea]) {
      assert.equal(await choose([martin.id, person.id]), 'E_TEACHER_REFUSED')
    }
    const teachings = await Teaching.all()
    assert.isNull(await choose([substitute.id]))
    assert.deepEqual(await shown(), [substitute.id])
    assert.isNull(await choose([]))
    assert.deepEqual(await shown(), [])
    assert.isNull(await choose(null))
    assert.isNull(await shown())
    const after = await Teaching.all()
    assert.lengthOf(after, teachings.length)
  })

  test('take groups of their year, and rooms', async ({ client, assert }) => {
    const { browser, split, list, classOfPaul } = await createDraft(client)
    await split([HOUR])
    const [{ id }] = await list()
    const next = await createNextYear()
    const foreign = await Group.create({ schoolYearId: next.id, kind: 'class', name: '2de Z' })
    const site = await Site.create({ name: 'Principal' })
    const room = await Room.create({ siteId: site.id, name: 'B204' })
    const change = (body: object) =>
      codeOf(browser, 'PATCH', `/api/lessons/${id}`, { version: 1, ...body })
    assert.equal(await change({ groupIds: [foreign.id] }), 'E_REFERENCE_NOT_FOUND')
    assert.equal(await change({ groupIds: [] }), 'VALIDATION_ERROR')
    assert.equal(await change({ roomIds: [foreign.id] }), 'E_REFERENCE_NOT_FOUND')
    assert.isNull(await change({ groupIds: [classOfPaul.id], roomIds: [room.id] }))
    const [lesson] = await list()
    assert.containsSubset(lesson, { groupIds: [classOfPaul.id], roomIds: [room.id] })
  })

  test('keep what they use', async ({ client, assert }) => {
    const { browser, split, list, url, course } = await createDraft(client)
    const type = await RoomType.create({ name: 'Laboratoire' })
    const site = await Site.create({ name: 'Principal' })
    const room = await Room.create({ siteId: site.id, name: 'B204' })
    await split([{ ...HOUR, roomTypeId: type.id }])
    const [lesson] = await list()
    assert.equal(lesson.roomTypeId, type.id)
    const body = { version: 1, roomIds: [room.id] }
    await dataOf(browser, 'PATCH', `/api/lessons/${lesson.id}`, body)
    await Teaching.query().delete()
    const used = [`courses/${course.id}`, `rooms/${room.id}`, `room-types/${type.id}`]
    const remove = (address: string) => codeOf(browser, 'DELETE', `/api/${address}`)
    for (const address of used) assert.equal(await remove(address), 'E_IN_USE', address)

    const ids = { ids: [lesson.id] }
    assert.isNull(await codeOf(browser, 'POST', `${url}/lessons/remove`, ids))
    assert.equal(
      await codeOf(browser, 'POST', `${url}/lessons/remove`, ids),
      'E_REFERENCE_NOT_FOUND'
    )
    for (const address of used) assert.isNull(await remove(address), address)
  })
})
