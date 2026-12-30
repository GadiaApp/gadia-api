import { test } from '@japa/runner'
import type { ApiClient } from '@japa/api-client'
import testUtils from '@adonisjs/core/services/test_utils'
import Lesson from '#models/lesson'
import Occurrence from '#models/occurrence'
import Subject from '#models/subject'
import type { TestBrowser } from '#tests/helpers/browser'
import { createRoom, MONDAY, publishDay } from '#tests/helpers/days'
import { signInStaff } from '#tests/helpers/family'
import { lendRights } from '#tests/helpers/loans'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { at, entry, finish, openRollCall, sending, separateLevels } from '#tests/helpers/roll_calls'
import { onSchoolDay } from '#tests/helpers/school_day'
import { renewSession, signInAs } from '#tests/helpers/signed_in'

const NEXT_MONDAY = '2026-10-12'
const THIRD_MONDAY = '2026-10-19'
const WEEK = `from=${MONDAY}&to=2026-10-11`

const namesOf = (rows: { firstName?: string; name?: string }[]) =>
  rows.map(({ firstName, name }) => firstName ?? name)

async function setup(client: ApiClient) {
  const day = await publishDay(client)
  const { school, classB, classOfPaul, courses } = day
  const { subjectId } = courses.maths
  const send = (method: 'POST' | 'PUT', url: string, body: object, browser = school.browser) =>
    dataOf(browser, method, url, { isUrgent: true, ...body })
  const extraOf = (values: object = {}) => ({
    day: MONDAY,
    startMinute: 780,
    endMinute: 900,
    subjectId,
    groupIds: [classB.id, classOfPaul.id],
    teacherIds: [day.zoe.id],
    roomIds: [] as string[],
    isRoomPending: false,
    replaced: [] as object[],
    isUrgent: true,
    ...values,
  })
  const add = (values: object = {}, browser = school.browser) =>
    dataOf(browser, 'POST', '/api/occurrences', extraOf(values))
  const refuse = (values: object = {}, browser = school.browser) =>
    codeOf(browser, 'POST', '/api/occurrences', extraOf(values))
  const shownIn = async (id: string) => {
    const url = `/api/groups/${classB.id}/schedule?${WEEK}`
    const { lessons } = await dataOf(school.browser, 'GET', url)
    return lessons.find((one: any) => one.id === id)
  }
  const seen = async ({ id }: { id: string }) => {
    const { version } = await Occurrence.findOrFail(id)
    return { id, version }
  }
  const stateOf = async ({ id }: { id: string }) => {
    const row = await Occurrence.query()
      .where({ id })
      .preload('teachers')
      .preload('rooms')
      .preload('groups')
      .preload('replacedTeachers')
      .first()
    return {
      exists: row !== null,
      isCancelled: row?.isCancelled,
      by: row?.replacedById,
      isMoved: row?.isMoved,
      isRoomPending: row?.isRoomPending,
      teachers: namesOf(row?.teachers ?? []),
      groups: namesOf(row?.groups ?? []),
      replaced: namesOf(row?.replacedTeachers ?? []),
      rooms: namesOf(row?.rooms ?? []),
    }
  }
  return { ...day, send, extraOf, add, refuse, shownIn, seen, stateOf }
}

test.group('Extra lesson', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('shows to its pupils, and its teacher calls them', async ({ client, assert }) => {
    const day = await setup(client)
    const { id } = await day.add()
    const shown = await day.shownIn(id)
    assert.containsSubset(shown, { title: null, isExtra: true, startMinute: 780 })
    at('13:10')
    const zoe = await signInAs(client, day.zoe.id)
    const { pupils } = await dataOf(zoe, 'GET', `/api/occurrences/${id}/roll-call`)
    assert.sameMembers(namesOf(pupils), ['Léa', 'Nina', 'Oscar', 'Paul'])
  })

  test('refuses whoever is taken, and the wrong days', async ({ client, assert }) => {
    const day = await setup(client)
    assert.equal(await day.refuse({ startMinute: 540, endMinute: 595 }), 'E_LESSON_CLASH')
    assert.equal(await day.refuse({ day: '2027-09-10', teacherIds: [] }), 'E_INVALID_PLACE')
    assert.equal(await day.refuse({ startMinute: 783 }), 'VALIDATION_ERROR')
    assert.equal(await day.refuse({ endMinute: 780 }), 'E_INVALID_PLACE')
    assert.equal(await day.refuse({ day: '2026-09-28' }), 'E_LESSON_BEGUN')
    assert.equal(await day.refuse({ teacherIds: [day.lea.id] }), 'E_TEACHER_REFUSED')
  })

  test('replaces lessons, which come back with its end', async ({ client, assert }) => {
    const day = await setup(client)
    const english = await day.lessonOf(day.courses.english.id)
    const hour = { startMinute: 540, endMinute: 595 }
    const check = { day: MONDAY, ...hour, groupIds: [day.classB.id], teacherIds: [day.martin.id] }
    const found = await day.send('POST', '/api/occurrences/check', check)
    assert.deepEqual(
      found.lessons.map(({ id }: any) => id),
      [english.id]
    )
    assert.isTrue(found.canReplace)
    assert.isEmpty(found.clashes)

    const replaced = [await day.seen(english)]
    const people = { groupIds: [day.classB.id], teacherIds: [day.martin.id] }
    const extra = await day.add({ ...hour, ...people, replaced })
    assert.containsSubset(await day.stateOf(english), { isCancelled: true, by: extra.id })
    assert.isNull(await day.act('PUT', extra, 'cancellation'))
    assert.containsSubset(await day.stateOf(english), { isCancelled: false, by: null })
    assert.equal(await day.act('POST', extra, 'restore'), 'E_LESSON_CLASH')
  })

  test('gives the lessons back when it goes to another time, or is erased', async ({
    client,
    assert,
  }) => {
    const day = await setup(client)
    const english = await day.lessonOf(day.courses.english.id)
    const values = { startMinute: 540, endMinute: 595, groupIds: [day.classB.id] }
    const extra = await day.add({ ...values, replaced: [await day.seen(english)] })
    assert.isNull(await day.act('PUT', extra, 'place', { day: MONDAY, startMinute: 810 }))
    assert.containsSubset(await day.stateOf(english), { isCancelled: false })

    const other = { ...values, teacherIds: [day.martin.id], replaced: [await day.seen(english)] }
    const second = await day.add(other)
    assert.isNull(await day.act('POST', second, 'remove'))
    assert.containsSubset(await day.stateOf(second), { exists: false })
    assert.containsSubset(await day.stateOf(english), { isCancelled: false, by: null })
  })

  test('only replaces a lesson of its pupils at the same time', async ({ client, assert }) => {
    const day = await setup(client)
    const english = await day.lessonOf(day.courses.english.id)
    const sport = await day.lessonOf(day.courses.sport.id)
    const later = { replaced: [await day.seen(english)] }
    assert.equal(await day.refuse(later), 'E_INVALID_PLACE')
    const elsewhere = {
      startMinute: 480,
      endMinute: 535,
      groupIds: [day.classB.id],
      replaced: [await day.seen(sport)],
    }
    assert.equal(await day.refuse(elsewhere), 'E_LESSON_CLASH')
    assert.containsSubset(await day.stateOf(sport), { isCancelled: false })
  })

  test('stays out of the timetable, until a day without lessons', async ({ client, assert }) => {
    const day = await setup(client)
    const extra = await day.add()
    const url = `/api/years/${day.yearId}/closures`
    const other = { name: 'Pont', kind: 'bridge', startsOn: NEXT_MONDAY, endsOn: NEXT_MONDAY }
    await dataOf(day.browser, 'POST', url, other)
    assert.containsSubset(await day.stateOf(extra), { isCancelled: false })
    await dataOf(day.browser, 'POST', url, { ...other, startsOn: MONDAY, endsOn: MONDAY })
    assert.containsSubset(await day.stateOf(extra), { isCancelled: true })
    assert.equal(await day.act('POST', extra, 'restore'), 'E_NOTHING_TO_RESTORE')
  })

  test('is only for those who follow all its classes', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const { second } = await separateLevels(day)
    const { subjectId } = day.courses.maths
    const { browser } = await signInStaff(client, 'school_life', [second.id])
    const body = {
      ...{ day: MONDAY, startMinute: 780, endMinute: 835, subjectId },
      ...{ teacherIds: [], roomIds: [], isRoomPending: false, replaced: [], isUrgent: true },
    }
    const add = (...groupIds: string[]) =>
      codeOf(browser, 'POST', '/api/occurrences', { ...body, groupIds })
    assert.equal(await add(day.classB.id, day.classOfPaul.id), 'E_LESSON_NOT_FOUND')
    assert.isNull(await add(day.classB.id))
    assert.equal(
      await codeOf(day.teacher, 'POST', '/api/occurrences', { ...body, groupIds: [day.classB.id] }),
      'E_RIGHT_MISSING'
    )
  })

  test('cannot name oneself with a lent right', async ({ client, assert }) => {
    const day = await setup(client)
    await lendRights(day.manager.id, day.ines.id, 'timetable.change')
    const ines = await signInAs(client, day.ines.id)
    assert.equal(await day.refuse({ teacherIds: [day.ines.id] }, ines), 'E_LASTING_GAIN')
  })
})

test.group('Joined classes', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('come to one lesson, whose teacher calls them all', async ({ client, assert }) => {
    const day = await setup(client)
    const maths = await day.lessonOf(day.courses.maths.id)
    const sport = await day.lessonOf(day.courses.sport.id)
    const url = `/api/occurrences/${maths.id}/neighbours`
    const { lessons } = await dataOf(day.school.browser, 'GET', url)
    assert.deepEqual(
      lessons.map(({ id }: any) => id),
      [sport.id]
    )
    const other = await day.seen(sport)
    assert.isNull(await day.act('POST', maths, 'join', { other, isUrgent: true }))
    assert.containsSubset(await day.stateOf(sport), { isCancelled: true, by: maths.id })
    at('08:10')
    const martin = await signInAs(client, day.martin.id)
    const { pupils } = await dataOf(martin, 'GET', `/api/occurrences/${maths.id}/roll-call`)
    assert.sameMembers(namesOf(pupils), ['Léa', 'Nina', 'Oscar', 'Paul'])
    assert.isNull(await codeOf(martin, 'GET', `/api/pupils/${day.paul.id}/schedule?${WEEK}`))
  })

  test('go back to their own lesson with the usual one', async ({ client, assert }) => {
    const day = await setup(client)
    const maths = await day.lessonOf(day.courses.maths.id)
    const sport = await day.lessonOf(day.courses.sport.id)
    for (const [method, path] of [
      ['PUT', 'cancellation'],
      ['POST', 'restore'],
    ] as const) {
      await day.act('POST', maths, 'restore')
      const other = await day.seen(sport)
      assert.isNull(await day.act('POST', maths, 'join', { other }))
      assert.isNull(await day.act(method, maths, path))
      assert.containsSubset(await day.stateOf(sport), { isCancelled: false, by: null })
      assert.deepInclude(await day.stateOf(maths), { groups: ['2de B'] })
    }
  })

  test('need the same hour, and lessons that anybody can change', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const english = await day.lessonOf(day.courses.english.id)
    const { id, version } = await day.lessonOf(day.courses.spanish.id)
    const other = { id, version }
    assert.equal(await day.act('POST', english, 'join', { other }), 'E_INVALID_PLACE')
    const sport = await day.lessonOf(day.courses.sport.id)
    const { second } = await separateLevels(day)
    const { browser } = await signInStaff(client, 'school_life', [second.id])
    const far = { other: { id: sport.id, version: sport.version } }
    assert.equal(await day.act('POST', english, 'join', far, browser), 'E_LESSON_NOT_FOUND')
  })
})

test.group('Hours and teachers of a real lesson', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('it ends earlier, or starts when everybody is free', async ({ client, assert }) => {
    const day = await setup(client)
    const maths = await day.lessonOf(day.courses.maths.id)
    const change = (startMinute: number, endMinute: number) =>
      day.act('PUT', maths, 'hours', { startMinute, endMinute })
    assert.isNull(await change(480, 510))
    const shown = await day.shownIn(maths.id)
    assert.deepEqual(shown.planned, { date: MONDAY, startMinute: 480, endMinute: 535 })
    assert.equal(await change(480, 560), 'E_LESSON_CLASH')
    assert.isNull(await change(480, 535))
    assert.containsSubset(await day.stateOf(maths), { isMoved: false })
    assert.equal(await change(535, 535), 'E_INVALID_PLACE')
  })

  test('somebody joins the usual teacher, and sees the pupils that day', async ({
    client,
    assert,
  }) => {
    const day = await setup(client)
    const maths = await day.lessonOf(day.courses.maths.id)
    const teacherIds = [day.martin.id, day.ines.id]
    assert.equal(
      await day.act('PUT', maths, 'teachers', { teacherIds: [day.martin.id, day.ali.id] }),
      'E_LESSON_CLASH'
    )
    assert.isNull(await day.act('PUT', maths, 'teachers', { teacherIds }))
    const { teachers, replaced } = await day.stateOf(maths)
    assert.sameMembers(teachers, ['Claire', 'Inès'])
    assert.isEmpty(replaced)
    at('08:10')
    const ines = await signInAs(client, day.ines.id)
    assert.isNull(await codeOf(ines, 'GET', `/api/occurrences/${maths.id}/roll-call`))
  })

  test('a change goes on until a day, and tells where it could not', async ({ client, assert }) => {
    const day = await setup(client)
    const room = await createRoom('B204')
    const [first, second, third] = await Promise.all(
      [MONDAY, NEXT_MONDAY, THIRD_MONDAY].map((date) => day.lessonOf(day.courses.maths.id, date))
    )
    const taken = { day: NEXT_MONDAY, startMinute: 480, endMinute: 535, roomIds: [room.id] }
    await day.add({
      ...taken,
      groupIds: [day.classOfPaul.id],
      teacherIds: [],
      replaced: [await day.seen(await day.lessonOf(day.courses.sport.id, NEXT_MONDAY))],
    })
    const url = `/api/occurrences/${first.id}/rooms`
    const { version } = await day.seen(first)
    const body = { version, roomIds: [room.id], until: THIRD_MONDAY }
    assert.deepEqual(await day.send('PUT', url, body), {
      changed: 2,
      skipped: [{ day: NEXT_MONDAY, reason: 'taken' }],
    })
    assert.deepInclude(await day.stateOf(second), { rooms: [] })
    assert.deepInclude(await day.stateOf(third), { rooms: ['B204'] })

    const next = { version: version + 1, teacherId: day.ines.id, absentId: day.martin.id }
    const substitute = `/api/occurrences/${first.id}/substitute`
    const result = await day.send('PUT', substitute, { ...next, until: NEXT_MONDAY })
    assert.deepEqual(result, { changed: 2, skipped: [] })
    assert.deepInclude(await day.stateOf(second), { teachers: ['Inès'] })
    assert.deepInclude(await day.stateOf(third), { teachers: ['Claire'] })
  })
})

test.group('Room to confirm', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('is kept, and only told to those who change lessons', async ({ client, assert }) => {
    const day = await setup(client)
    const maths = await day.lessonOf(day.courses.maths.id)
    const room = await createRoom('B204')
    const change = { roomIds: [room.id], isPending: true }
    assert.isNull(await day.act('PUT', maths, 'rooms', change))
    const shown = await day.shownIn(maths.id)
    assert.containsSubset(shown, { isRoomPending: true, rooms: [] })
    const { lesson } = await dataOf(day.school.browser, 'GET', `/api/occurrences/${maths.id}`)
    assert.deepEqual(namesOf(lesson.keptRooms), ['B204'])
    const { pending } = await day.readDay()
    assert.deepEqual(
      pending.map(({ id }: any) => id),
      [maths.id]
    )
    const free = await dataOf(
      day.school.browser,
      'GET',
      `/api/bookings/free?day=${MONDAY}&startMinute=480&endMinute=535`
    )
    assert.isEmpty(free.rooms)
    assert.isNull(await day.act('PUT', maths, 'rooms', { roomIds: [room.id] }))
    const confirmed = await day.readDay()
    assert.isEmpty(confirmed.pending)
  })

  test('follows the lesson of the timetable', async ({ client, assert }) => {
    const day = await setup(client)
    const maths = await day.lessonOf(day.courses.maths.id)
    await Lesson.query().where({ id: maths.lessonId! }).update({ isRoomPending: true })
    assert.isNull(await day.act('PUT', maths, 'cancellation'))
    assert.isNull(await day.act('POST', maths, 'restore'))
    assert.containsSubset(await day.stateOf(maths), { isRoomPending: true })
  })
})

test.group('Word on a lesson', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  const write = (
    browser: TestBrowser,
    { id }: { id: string },
    version: number,
    note: string | null
  ) => codeOf(browser, 'PUT', `/api/occurrences/${id}/note`, { version, note })

  test('is written by the teacher of the lesson, and read by the pupils', async ({
    client,
    assert,
  }) => {
    const day = await setup(client)
    const maths = await day.lessonOf(day.courses.maths.id)
    const martin = await signInAs(client, day.martin.id)
    const { version } = await dataOf(martin, 'GET', `/api/occurrences/${maths.id}/note`)
    assert.isNull(await write(martin, maths, version, 'Apporter la blouse'))
    assert.equal(await write(martin, maths, version, 'Trop tard'), 'E_CHANGED_MEANWHILE')
    const lea = await signInAs(client, day.lea.id)
    const url = `/api/pupils/${day.lea.id}/schedule?${WEEK}`
    const { lessons } = await dataOf(lea, 'GET', url)
    assert.equal(lessons.find(({ id }: any) => id === maths.id).note, 'Apporter la blouse')
    assert.isNull(await write(day.school.browser, maths, version + 1, null))
  })

  test('is refused to anybody else, and once the lesson is over', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const { version } = day.maths
    const zoe = await signInAs(client, day.zoe.id)
    const lea = await signInAs(client, day.lea.id)
    assert.equal(await write(zoe, day.maths, version, 'Bonjour'), 'E_LESSON_NOT_FOUND')
    assert.equal(await write(lea, day.maths, version, 'Bonjour'), 'E_RIGHT_MISSING')
    at('09:00')
    await renewSession(client, day.teacher, day.martin.id)
    assert.equal(await write(day.teacher, day.maths, version, 'Bonjour'), 'E_LESSON_BEGUN')
  })
})

test.group('Many lessons at once', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('are cancelled together or not at all, then come back', async ({ client, assert }) => {
    const day = await setup(client)
    const read = async () => {
      const { lessons } = await dataOf(day.school.browser, 'GET', `/api/days/${MONDAY}/lessons`)
      return lessons as { id: string; version: number; isCancelled: boolean }[]
    }
    const cancelledOnes = async () => {
      const found = await read()
      return found.filter(({ isCancelled }) => isCancelled)
    }
    const before = await read()
    const lessons = before.map(({ id, version }) => ({ id, version }))
    assert.lengthOf(lessons, 4)
    const wrong = lessons.map((one, index) => ({ ...one, version: index === 3 ? 9 : one.version }))
    const url = '/api/occurrences/cancellations'
    const body = { isUrgent: true, lessons: wrong }
    assert.equal(await codeOf(day.school.browser, 'POST', url, body), 'E_CHANGED_MEANWHILE')
    assert.isEmpty(await cancelledOnes())
    await day.send('POST', url, { lessons })
    const cancelled = await read()
    assert.isTrue(cancelled.every(({ isCancelled }) => isCancelled))
    const again = cancelled.map(({ id, version }) => ({ id, version }))
    const back = await day.send('POST', '/api/occurrences/restorations', { lessons: again })
    assert.deepEqual(back, { keptCancelled: [] })
    assert.isEmpty(await cancelledOnes())
  })

  test('a lesson that was called stops them', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const pupils = [entry(day.lea.id), entry(day.pupilOfMartin.id)]
    await finish(day.teacher, day.maths.id, sending(pupils))
    const lessons = [{ id: day.maths.id, version: day.maths.version }]
    const url = '/api/occurrences/cancellations'
    const body = { isUrgent: true, lessons }
    assert.equal(await codeOf(day.browser, 'POST', url, body), 'E_LESSON_CALLED')
  })
})

test.group('Activities that nobody teaches', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('can be given by the staff, who gain no right on the pupils', async ({ client, assert }) => {
    const day = await setup(client)
    const { person, browser } = await signInStaff(client, 'supervisor')
    const values = { name: 'Permanence', shortName: 'Perm.', colour: 3, isGeneric: true }
    const { id: subjectId } = await Subject.create(values)
    const teacherIds = [person.id]
    assert.equal(await day.refuse({ teacherIds }), 'E_TEACHER_REFUSED')
    assert.equal(await day.refuse({ subjectId, teacherIds: [day.lea.id] }), 'E_TEACHER_REFUSED')

    const list = async () => {
      const { people } = await dataOf(day.school.browser, 'GET', `/api/days/${MONDAY}/staff`)
      return people.map((one: any) => [one.id, one.roles])
    }
    assert.deepInclude(await list(), [person.id, ['supervisor']])
    assert.equal(await codeOf(browser, 'GET', `/api/days/${MONDAY}/staff`), 'E_RIGHT_MISSING')

    const own = async () => {
      const { schedules } = await dataOf(browser, 'GET', '/api/schedules/mine')
      return schedules
    }
    const calls = async (id: string) =>
      await codeOf(browser, 'GET', `/api/occurrences/${id}/roll-call`)
    assert.isEmpty(await own())
    const { id } = await day.add({ subjectId, teacherIds })
    const schedules = await own()
    assert.deepEqual([schedules.length, schedules[0].id], [1, person.id])
    assert.isNotNull(await calls(id))

    const { teachers } = await dataOf(
      day.school.browser,
      'GET',
      `/api/occurrences/${id}/substitutes`
    )
    const free = teachers.map((one: any) => one.id)
    assert.include(free, day.school.person.id)
    assert.notInclude(free, person.id)
  })
})

test.group('Teachers asked elsewhere', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('have it in their timetable, and their lessons wait', async ({ client, assert }) => {
    const day = await setup(client)
    await day.declare(day.martin.id, { duty: 'Jury' })
    const { absences, pending } = await day.readDay()
    assert.containsSubset(absences, [{ kind: 'duty', title: 'Jury' }])
    assert.lengthOf(pending, 1)
    const martin = await signInAs(client, day.martin.id)
    const url = `/api/teachers/${day.martin.id}/schedule?${WEEK}`
    const { duties } = await dataOf(martin, 'GET', url)
    assert.deepEqual(namesOf(duties.map(({ title }: any) => ({ name: title }))), ['Jury'])
  })

  test('their duty can be renamed, never the reason of an absence', async ({ client, assert }) => {
    const day = await setup(client)
    const period = { startsOn: MONDAY, startMinute: 480, endsOn: MONDAY, endMinute: 600 }
    const change = (id: string, values: object) =>
      codeOf(day.school.browser, 'PATCH', `/api/teacher-absences/${id}`, { ...period, ...values })
    const titles = async () => {
      const { absences } = await day.readDay()
      return absences.map(({ title }: any) => title)
    }
    const duty = await day.declare(day.martin.id, { duty: 'Jury' })
    assert.isNull(await change(duty.id, {}))
    assert.deepEqual(await titles(), ['Jury'])
    assert.isNull(await change(duty.id, { duty: 'Conseil' }))
    assert.deepEqual(await titles(), ['Conseil'])
    const absence = await day.declare(day.zoe.id, { reason: 'Hôpital' })
    assert.equal(await change(absence.id, { duty: 'Hôpital' }), 'E_CHANGED_MEANWHILE')
    assert.sameMembers(await titles(), ['Conseil', null])
  })

  test('an absence never shows there, nor takes a hidden reason for a duty', async ({
    client,
    assert,
  }) => {
    const day = await setup(client)
    await day.declare(day.martin.id, { reason: 'Hôpital' })
    const url = `/api/teachers/${day.martin.id}/schedule?${WEEK}`
    const { duties } = await dataOf(day.school.browser, 'GET', url)
    assert.isEmpty(duties)
    const period = { startsOn: MONDAY, startMinute: 480, endsOn: MONDAY, endMinute: 600 }
    const both = { teacherIds: [day.zoe.id], ...period, duty: 'Jury', reason: 'Secret' }
    const refusal = await codeOf(day.school.browser, 'POST', '/api/teacher-absences', both)
    assert.equal(refusal, 'VALIDATION_ERROR')
  })

  test('several people are declared at once, without those already away', async ({
    client,
    assert,
  }) => {
    const day = await setup(client)
    await day.declare(day.martin.id)
    const period = { startsOn: MONDAY, startMinute: 480, endsOn: MONDAY, endMinute: 1020 }
    const teacherIds = [day.martin.id, day.zoe.id, day.ali.id]
    const url = '/api/teacher-absences'
    const { ids, alreadyAway } = await dataOf(day.school.browser, 'POST', url, {
      teacherIds,
      ...period,
    })
    assert.lengthOf(ids, 2)
    assert.deepEqual(alreadyAway, [day.martin.id])
  })
})
