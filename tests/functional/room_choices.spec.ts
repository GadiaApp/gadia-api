import { test } from '@japa/runner'
import type { ApiClient } from '@japa/api-client'
import testUtils from '@adonisjs/core/services/test_utils'
import Enrolment from '#models/enrolment'
import Lesson from '#models/lesson'
import Occurrence from '#models/occurrence'
import RoomType from '#models/room_type'
import { createRoom, goTo, MONDAY, publishDay } from '#tests/helpers/days'
import { linkDisplay, pageOf } from '#tests/helpers/displays'
import { listAccesses } from '#tests/helpers/logs'
import { codeOf, dataOf, pick } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { renewSession, signInAs } from '#tests/helpers/signed_in'

const LATER = '2026-10-12'
const LAST = '2026-10-19'

/**
 * The sport lesson of 1re A only asks for a sports room: Ali says which one.
 */
async function openSports(client: ApiClient) {
  const day = await publishDay(client)
  const type = await RoomType.create({ name: 'Équipement sportif' })
  const [pool, gym, lab] = [
    await createRoom('Piscine'),
    await createRoom('Gymnase'),
    await createRoom('Labo 1'),
  ]
  for (const room of [pool, gym]) await room.related('types').attach([type.id])
  const sport = await day.lessonOf(day.courses.sport.id)
  const typical = await Lesson.findOrFail(sport.lessonId)
  await typical.merge({ needsRoom: true, roomTypeId: type.id }).save()
  const ali = await signInAs(client, day.ali.id)
  const url = (id = sport.id) => `/api/occurrences/${id}/room-choice`
  const bodyOf = async (id: string, values: object) => {
    const { version } = await Occurrence.findOrFail(id)
    return { version, roomId: pool.id, ...values }
  }
  const choose = async (values: object = {}, id = sport.id, browser = ali) =>
    codeOf(browser, 'PUT', url(id), await bodyOf(id, values))
  const chooseUntil = async (until: string, values: object = {}) =>
    dataOf(ali, 'PUT', url(), await bodyOf(sport.id, { until, ...values }))
  const roomsOn = async (heldOn: string) => {
    const lesson = await day.lessonOf(day.courses.sport.id, heldOn)
    await lesson.load('rooms')
    return lesson.rooms.map(({ name }) => name)
  }
  const shown = (browser = ali, owner = `teachers/${day.ali.id}`) =>
    pick(
      dataOf(browser, 'GET', `/api/${owner}/schedule?from=${MONDAY}&to=${MONDAY}`),
      ({ lessons }) => lessons.find(({ id }: any) => id === sport.id)
    )
  return {
    ...day,
    type,
    pool,
    gym,
    lab,
    sport,
    aliBrowser: ali,
    url,
    choose,
    chooseUntil,
    roomsOn,
    shown,
  }
}

/**
 * The same, once a calculation has kept the gymnasium for each week
 */
async function openKept(client: ApiClient) {
  const sports = await openSports(client)
  const { sport, gym } = sports
  const typical = await Lesson.findOrFail(sport.lessonId)
  await typical.merge({ isRoomPending: true }).save()
  await typical.related('rooms').sync([gym.id])
  const real = await Occurrence.query().where('lessonId', typical.id)
  for (const one of real) {
    await one.merge({ isRoomPending: true }).save()
    await one.related('rooms').sync([gym.id])
  }
  return sports
}

test.group('Room choices', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('lets the teacher take a free room of the right type', async ({ client, assert }) => {
    const { aliBrowser, url, choose, shown, pool } = await openSports(client)
    assert.containsSubset(await shown(), { roomType: 'Équipement sportif', rooms: [] })
    const choice = await dataOf(aliBrowser, 'GET', url())
    assert.equal(choice.roomType, 'Équipement sportif')
    assert.isNull(choice.roomId)
    assert.deepEqual(
      choice.rooms.map(({ name }: any) => name),
      ['Gymnase', 'Piscine']
    )
    assert.isNull(await choose())
    assert.containsSubset(await shown(), {
      hasOtherRooms: false,
      roomType: 'Équipement sportif',
      rooms: [{ name: 'Piscine' }],
    })
    assert.equal(await pick(dataOf(aliBrowser, 'GET', url()), (one) => one.roomId), pool.id)
    const lines = await listAccesses()
    assert.isTrue(lines.some(({ action }) => action === 'lesson.room'))
  })

  test('is never told as a change', async ({ client, assert }) => {
    const { choose, readDay, browser, manager, ali, aliBrowser, school, sport } =
      await openSports(client)
    goTo(`${MONDAY}T06:30:00Z`)
    await renewSession(client, browser, manager.id)
    await renewSession(client, aliBrowser, ali.id)
    await renewSession(client, school.browser, school.person.id)
    assert.isNull(await choose())
    assert.notInclude(JSON.stringify(await readDay()), sport.id)
    const floor = await linkDisplay(client, browser)
    await floor.save([pageOf({ kind: 'day_changes' })])
    const { pages } = await floor.read()
    assert.deepEqual(pages[0].panels[0].changes, [])
  })

  test('shows at once on the floor, and says who still has to choose', async ({
    client,
    assert,
  }) => {
    const { choose, pool, gym, lab, browser, manager, ali, aliBrowser } = await openSports(client)
    goTo(`${MONDAY}T06:30:00Z`)
    await renewSession(client, browser, manager.id)
    await renewSession(client, aliBrowser, ali.id)
    const floor = await linkDisplay(client, browser)
    const show = (roomIds: string[]) =>
      floor.save([
        pageOf({ kind: 'room_lessons', settings: { roomIds, hours: 2, showsTeachers: false } }),
      ])
    const content = () => pick(floor.read(), ({ pages }) => pages[0].panels[0])
    await show([lab.id])
    assert.deepEqual(await pick(content(), (one) => one.waiting), [])
    await show([pool.id, gym.id])
    const before = await content()
    assert.deepEqual([before.lessons.length, before.waiting.length], [0, 1])
    assert.containsSubset(before.waiting[0], { subject: 'EPS', roomType: 'Équipement sportif' })
    assert.isNull(await choose())
    const after = await content()
    assert.deepEqual(after.waiting, [])
    assert.deepEqual(
      after.lessons.map(({ subject, roomId }: any) => [subject, roomId]),
      [['EPS', pool.id]]
    )
  })

  test('goes on until a day, then takes another room', async ({ client, assert }) => {
    const { chooseUntil, roomsOn, gym } = await openSports(client)
    assert.deepEqual(await chooseUntil(LAST), { changed: 3, skipped: [] })
    assert.deepEqual(await roomsOn(LAST), ['Piscine'])
    assert.deepEqual(await roomsOn('2026-10-26'), [])
    assert.deepEqual(await chooseUntil(LATER, { roomId: gym.id }), { changed: 2, skipped: [] })
    assert.deepEqual(await roomsOn(LATER), ['Gymnase'])
    assert.deepEqual(await roomsOn(LAST), ['Piscine'])
    assert.deepEqual(await chooseUntil(LAST, { roomId: null }), { changed: 3, skipped: [] })
    assert.deepEqual(await roomsOn(LAST), [])
  })

  test('leaves a week where the room is taken, or decided by the school', async ({
    client,
    assert,
  }) => {
    const { chooseUntil, roomsOn, act, lessonOf, courses, pool, lab } = await openSports(client)
    const maths = await lessonOf(courses.maths.id, LATER)
    assert.isNull(await act('PUT', maths, 'rooms', { roomIds: [pool.id] }))
    const last = await lessonOf(courses.sport.id, LAST)
    assert.isNull(await act('PUT', last, 'rooms', { roomIds: [lab.id] }))
    assert.deepEqual(await chooseUntil(LAST), {
      changed: 1,
      skipped: [
        { day: LATER, reason: 'taken' },
        { day: LAST, reason: 'changed' },
      ],
    })
    assert.deepEqual(await roomsOn(LAST), ['Labo 1'])
  })

  test('refuses what is not for this teacher to choose', async ({ client, assert }) => {
    const sports = await openSports(client)
    const { choose, act, courses, lessonOf, lab, pool, sport, chooseUntil } = sports
    const claire = await signInAs(client, sports.martin.id)
    assert.equal(await choose({ roomId: lab.id }), 'E_ROOM_TYPE')
    assert.equal(await choose({}, sport.id, claire), 'E_LESSON_NOT_FOUND')
    const maths = await lessonOf(courses.maths.id)
    assert.equal(await choose({}, maths.id, claire), 'E_ROOM_TYPE')
    assert.isNull(await act('PUT', maths, 'rooms', { roomIds: [pool.id] }))
    assert.equal(await choose(), 'E_LESSON_CLASH')
    assert.isNull(await act('PUT', maths, 'rooms', { roomIds: [] }))
    assert.equal(await pick(chooseUntil(LAST), ({ changed }) => changed), 3)
    assert.isNull(await act('PUT', sport, 'rooms', { roomIds: [lab.id] }))
    assert.equal(await choose(), 'E_ROOM_TYPE')
  })

  test('keeps the room when the school undoes something else', async ({ client, assert }) => {
    const { choose, act, sport, roomsOn, zoe } = await openSports(client)
    assert.isNull(await choose())
    assert.isNull(await act('PUT', sport, 'teachers', { teacherIds: [zoe.id] }))
    assert.isNull(await act('POST', sport, 'restore'))
    assert.deepEqual(await roomsOn(MONDAY), ['Piscine'])
  })

  test('tells the family where, the same evening', async ({ client, assert }) => {
    const { choose, aliBrowser, ali, classOfPaul, shown } = await openSports(client)
    const { pupilId } = await Enrolment.query().where('groupId', classOfPaul.id).firstOrFail()
    goTo('2026-10-04T20:30:00Z')
    await renewSession(client, aliBrowser, ali.id)
    assert.isNull(await choose())
    const pupil = await signInAs(client, pupilId)
    assert.containsSubset(await shown(pupil, `pupils/${pupilId}`), {
      rooms: [{ name: 'Piscine' }],
      hasOtherRooms: false,
    })
  })

  test('confirms the room that the timetable keeps', async ({ client, assert }) => {
    const { aliBrowser, url, choose, shown, gym } = await openKept(client)
    assert.containsSubset(await shown(), { isRoomPending: true, rooms: [] })
    const choice = await dataOf(aliBrowser, 'GET', url())
    assert.deepEqual([choice.roomId, choice.keptRoomId], [null, gym.id])
    assert.equal(choice.rooms.length, 2)
    assert.isNull(await choose({ roomId: gym.id }))
    assert.containsSubset(await shown(), {
      isRoomPending: false,
      hasOtherRooms: false,
      rooms: [{ name: 'Gymnase' }],
    })
    const after = await dataOf(aliBrowser, 'GET', url())
    assert.deepEqual([after.roomId, after.keptRoomId], [gym.id, null])
  })

  test('takes another room than the one that is kept, then gives it back', async ({
    client,
    assert,
  }) => {
    const { chooseUntil, roomsOn, shown, act, lessonOf, courses, gym } = await openKept(client)
    assert.deepEqual(await chooseUntil(LAST), { changed: 3, skipped: [] })
    assert.deepEqual(await roomsOn(LAST), ['Piscine'])
    assert.containsSubset(await shown(), { hasOtherRooms: false, rooms: [{ name: 'Piscine' }] })
    const maths = await lessonOf(courses.maths.id, LATER)
    assert.isNull(await act('PUT', maths, 'rooms', { roomIds: [gym.id] }))
    assert.deepEqual(await chooseUntil(LAST, { roomId: null }), {
      changed: 2,
      skipped: [{ day: LATER, reason: 'taken' }],
    })
    assert.deepEqual(await roomsOn(LATER), ['Piscine'])
    assert.deepEqual(await roomsOn(LAST), ['Gymnase'])
    assert.containsSubset(await shown(), { isRoomPending: true, rooms: [] })
  })

  test('tells no change when the school confirms a room, the same evening', async ({
    client,
    assert,
  }) => {
    const { act, sport, gym, shown, school, readDay, classOfPaul, browser, manager } =
      await openKept(client)
    const typical = await Lesson.findOrFail(sport.lessonId)
    await typical.merge({ roomTypeId: null }).save()
    const { pupilId } = await Enrolment.query().where('groupId', classOfPaul.id).firstOrFail()
    goTo('2026-10-04T20:30:00Z')
    await renewSession(client, school.browser, school.person.id)
    await renewSession(client, browser, manager.id)
    assert.isNull(await act('PUT', sport, 'rooms', { roomIds: [gym.id], isUrgent: false }))
    const pupil = await signInAs(client, pupilId)
    assert.containsSubset(await shown(pupil, `pupils/${pupilId}`), {
      rooms: [{ name: 'Gymnase' }],
      hasOtherRooms: false,
      isRoomPending: false,
      isRoomOpen: true,
    })
    assert.notInclude(JSON.stringify(await readDay()), sport.id)
  })

  test('leaves to the school the room that it keeps itself', async ({ client, assert }) => {
    const { choose, act, sport, pool } = await openKept(client)
    assert.isNull(await act('PUT', sport, 'rooms', { roomIds: [pool.id], isPending: true }))
    assert.equal(await choose(), 'E_ROOM_TYPE')
  })

  test('says on the floor who still has to confirm', async ({ client, assert }) => {
    const { choose, pool, gym, browser, manager, ali, aliBrowser } = await openKept(client)
    goTo(`${MONDAY}T06:30:00Z`)
    await renewSession(client, browser, manager.id)
    await renewSession(client, aliBrowser, ali.id)
    const floor = await linkDisplay(client, browser)
    const roomIds = [pool.id, gym.id]
    await floor.save([
      pageOf({ kind: 'room_lessons', settings: { roomIds, hours: 2, showsTeachers: false } }),
    ])
    const content = () => pick(floor.read(), ({ pages }) => pages[0].panels[0])
    const before = await content()
    assert.deepEqual([before.lessons.length, before.waiting.length], [0, 1])
    assert.notInclude(JSON.stringify(before.waiting), 'Gymnase')
    assert.isNull(await choose({ roomId: gym.id }))
    const after = await content()
    assert.deepEqual([after.lessons.length, after.waiting.length], [1, 0])
    assert.equal(after.lessons[0].roomId, gym.id)
  })
})
