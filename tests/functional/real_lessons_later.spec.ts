import { test } from '@japa/runner'
import type { ApiClient } from '@japa/api-client'
import testUtils from '@adonisjs/core/services/test_utils'
import Lesson from '#models/lesson'
import Occurrence from '#models/occurrence'
import Teaching from '#models/teaching'
import { createRoom, MONDAY, publishDay } from '#tests/helpers/days'
import { signInStaff } from '#tests/helpers/family'
import { lendRights } from '#tests/helpers/loans'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { at, separateLevels } from '#tests/helpers/roll_calls'
import { onSchoolDay } from '#tests/helpers/school_day'
import { renewSession, signInAs } from '#tests/helpers/signed_in'
import { publishDraft } from '#tests/helpers/timetables'

const NEXT_MONDAY = '2026-10-12'
const THIRD_MONDAY = '2026-10-19'
const WEEK = `from=${MONDAY}&to=2026-10-11`

async function setup(client: ApiClient) {
  const day = await publishDay(client)
  const { school, classB, courses } = day
  const maths = await day.lessonOf(courses.maths.id)
  const sport = await day.lessonOf(courses.sport.id)
  const seen = async ({ id }: { id: string }) => {
    const { version } = await Occurrence.findOrFail(id)
    return { id, version }
  }
  const stateOf = async ({ id }: { id: string }) => {
    const row = await Occurrence.query()
      .where({ id })
      .preload('teachers')
      .preload('rooms')
      .firstOrFail()
    return {
      isCancelled: row.isCancelled,
      by: row.replacedById,
      isRoomPending: row.isRoomPending,
      teachers: row.teachers.map(({ firstName }) => firstName).toSorted(),
      rooms: row.rooms.map(({ name }) => name),
    }
  }
  const add = (values: object) =>
    dataOf(school.browser, 'POST', '/api/occurrences', {
      day: MONDAY,
      startMinute: 480,
      endMinute: 535,
      subjectId: courses.maths.subjectId,
      title: null,
      groupIds: [classB.id],
      teacherIds: [],
      roomIds: [],
      isRoomPending: false,
      replaced: [],
      isUrgent: true,
      ...values,
    })
  const join = async () => day.act('POST', maths, 'join', { other: await seen(sport) })
  const copy = async (moves: { courseId: string; weekday: number; startMinute: number }[]) => {
    const body = { name: 'Suite', fromId: day.id }
    const { id } = await dataOf(day.browser, 'POST', `${day.year}/timetables`, body)
    const { lessons } = await day.read(id)
    const places = moves.map(({ courseId, ...place }) => ({
      id: lessons.find((one: any) => one.courseId === courseId).id as string,
      ...place,
    }))
    return { id: id as string, places }
  }
  return { ...day, maths, sport, seen, stateOf, add, join, copy }
}

test.group('Real lessons and a new version', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('pupils sent to a lesson that goes away have their own again', async ({
    client,
    assert,
  }) => {
    const day = await setup(client)
    assert.isNull(await day.join())
    const move = { courseId: day.courses.maths.id, weekday: 2, startMinute: 480 }
    const { id, places } = await day.copy([move])
    const before = await day.seen(day.sport)
    assert.isNull(await publishDraft(day.browser, id, places))
    assert.isNull(await Occurrence.find(day.maths.id))
    assert.containsSubset(await day.stateOf(day.sport), { isCancelled: false, by: null })
    const after = await day.seen(day.sport)
    assert.isAbove(after.version, before.version)
  })

  test('an extra lesson that meets the new timetable is told', async ({ client, assert }) => {
    const day = await setup(client)
    const extra = await day.add({ startMinute: 670, endMinute: 725, teacherIds: [day.ali.id] })
    const move = { courseId: day.courses.english.id, weekday: 1, startMinute: 670 }
    const { id, places } = await day.copy([move])
    const { lessons } = await day.read(id)
    const versions = new Map(lessons.map((one: any) => [one.id, one.version]))
    const url = `/api/timetables/${id}`
    await dataOf(day.browser, 'POST', `${url}/moves`, {
      moves: places.map(({ id: lessonId, ...place }) => ({
        id: lessonId,
        version: versions.get(lessonId),
        place,
      })),
    })
    const { troubledChanges } = await dataOf(day.browser, 'GET', `${url}/publication`)
    assert.containsSubset(troubledChanges, [{ occurrenceId: extra.id, codes: ['pupils_busy'] }])
  })

  test('a change until a date leaves the weeks of another teacher alone', async ({
    client,
    assert,
  }) => {
    const day = await setup(client)
    const { maths } = day.courses
    await Teaching.query()
      .where({ courseId: maths.id, teacherId: day.martin.id })
      .update({ endsOn: '2026-10-18' })
    await Teaching.create({ courseId: maths.id, teacherId: day.zoe.id, startsOn: THIRD_MONDAY })
    const third = await day.lessonOf(maths.id, THIRD_MONDAY)
    await third.related('teachers').sync([day.zoe.id])
    const { version } = await day.seen(day.maths)
    const body = { version, isUrgent: true, teacherId: day.ines.id, absentId: day.martin.id }
    const url = `/api/occurrences/${day.maths.id}/substitute`
    const until = { ...body, until: THIRD_MONDAY }
    assert.deepEqual(await dataOf(day.school.browser, 'PUT', url, until), {
      changed: 2,
      skipped: [{ day: THIRD_MONDAY, reason: 'changed' }],
    })
    assert.deepInclude(await day.stateOf(third), { teachers: ['Zoé'] })
  })
})

test.group('Lessons that come back', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('never meet the extra one that replaced them', async ({ client, assert }) => {
    const day = await setup(client)
    await day.add({ replaced: [await day.seen(day.maths)] })
    assert.equal(await day.act('POST', day.maths, 'restore'), 'E_LESSON_CLASH')
  })

  test('never meet an extra one added since', async ({ client, assert }) => {
    const day = await setup(client)
    assert.isNull(await day.act('PUT', day.maths, 'cancellation'))
    await day.add({})
    assert.equal(await day.act('POST', day.maths, 'restore'), 'E_LESSON_CLASH')
  })

  test('come back all together after a join, whatever the order', async ({ client, assert }) => {
    const day = await setup(client)
    for (const isReversed of [false, true]) {
      assert.isNull(await day.join())
      const lessons = [await day.seen(day.maths), await day.seen(day.sport)]
      const body = { isUrgent: true, lessons: isReversed ? lessons.toReversed() : lessons }
      const url = '/api/occurrences/restorations'
      const result = await dataOf(day.school.browser, 'POST', url, body)
      assert.deepEqual(result, { keptCancelled: [] })
      assert.containsSubset(await day.stateOf(day.sport), { isCancelled: false, by: null })
    }
  })

  test('stay cancelled when the whole day is', async ({ client, assert }) => {
    const day = await setup(client)
    assert.isNull(await day.join())
    const url = '/api/occurrences/cancellations'
    const lessons = [await day.seen(day.maths)]
    await dataOf(day.school.browser, 'POST', url, { isUrgent: true, lessons })
    assert.containsSubset(await day.stateOf(day.sport), { isCancelled: true })
    assert.isNull(await day.act('POST', day.maths, 'restore'))
    assert.containsSubset(await day.stateOf(day.sport), { isCancelled: false })
  })
})

test.group('What a change must not tell or give', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('a room to confirm is not in the timetable of the room', async ({ client, assert }) => {
    const day = await setup(client)
    const room = await createRoom('B204')
    const roomIds = [room.id]
    const teacher = await signInAs(client, day.martin.id)
    const read = async () => {
      const { lessons } = await dataOf(teacher, 'GET', `/api/rooms/${room.id}/schedule?${WEEK}`)
      return lessons.length as number
    }
    assert.isNull(await day.act('PUT', day.maths, 'rooms', { roomIds, isPending: true }))
    assert.equal(await read(), 0)
    assert.isNull(await day.act('PUT', day.maths, 'rooms', { roomIds }))
    assert.equal(await read(), 1)
  })

  test('a room to confirm until a date is confirmed until a date', async ({ client, assert }) => {
    const day = await setup(client)
    const room = await createRoom('B204')
    const url = `/api/occurrences/${day.maths.id}/rooms`
    const send = async (isPending: boolean) => {
      const { version } = await day.seen(day.maths)
      const body = { version, isUrgent: true, roomIds: [room.id], isPending, until: NEXT_MONDAY }
      return dataOf(day.school.browser, 'PUT', url, body)
    }
    assert.deepEqual(await send(true), { changed: 2, skipped: [] })
    assert.deepEqual(await send(false), { changed: 2, skipped: [] })
    const next = await day.lessonOf(day.courses.maths.id, NEXT_MONDAY)
    assert.deepInclude(await day.stateOf(next), { isRoomPending: false, rooms: ['B204'] })
  })

  test('a lent right never brings the pupils of others to oneself', async ({ client, assert }) => {
    const day = await setup(client)
    const { second, first } = await separateLevels(day as any)
    const { person, browser } = await signInStaff(client, 'school_life', [second.id])
    const lender = await signInStaff(client, 'school_life', [first.id])
    await lendRights(lender.person.id, person.id, 'timetable.change')
    const { courseId } = day.maths
    await Teaching.create({ courseId: courseId!, teacherId: person.id, startsOn: '2026-09-01' })
    await day.maths.related('teachers').sync([person.id])
    const other = await day.seen(day.sport)
    assert.equal(await day.act('POST', day.maths, 'join', { other }, browser), 'E_LASTING_GAIN')
  })

  test('a word stays while a change of the evening waits', async ({ client, assert }) => {
    const day = await setup(client)
    const { version } = await day.seen(day.maths)
    const url = `/api/occurrences/${day.maths.id}/note`
    const word = { version, note: 'Apporter la blouse' }
    assert.isNull(await codeOf(day.school.browser, 'PUT', url, word))
    const room = await createRoom('B204')
    at('20:30', '2026-10-01')
    await renewSession(client, day.school.browser, day.school.person.id)
    assert.isNull(await day.act('PUT', day.maths, 'rooms', { roomIds: [room.id] }))
    const lea = await signInAs(client, day.lea.id)
    const { lessons } = await dataOf(lea, 'GET', `/api/pupils/${day.lea.id}/schedule?${WEEK}`)
    const shown = lessons.find(({ id }: any) => id === day.maths.id)
    assert.containsSubset(shown, { rooms: [], note: 'Apporter la blouse' })
  })
})

test.group('Steps and open pages', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('a length read before the hours were cut is refused', async ({ client, assert }) => {
    const day = await setup(client)
    const { id } = await day.copy([])
    const { lessons } = await day.read(id)
    const slotsUrl = `${day.year}/slots`
    const { version, slots } = await dataOf(day.browser, 'GET', slotsUrl)
    await dataOf(day.browser, 'PUT', slotsUrl, { version, slots, stepsPerHour: 2 })
    const old = { version: lessons[0].version, slotCount: 1 }
    const code = await codeOf(day.browser, 'PATCH', `/api/lessons/${lessons[0].id}`, old)
    assert.equal(code, 'E_CHANGED_MEANWHILE')
    assert.lengthOf(await Lesson.query().where({ timetableId: id, slotCount: 2 }), 4)
  })
})
