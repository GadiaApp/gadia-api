import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Lesson from '#models/lesson'
import LessonLink from '#models/lesson_link'
import Room from '#models/room'
import RoomType from '#models/room_type'
import Site from '#models/site'
import Teaching from '#models/teaching'
import { signInStaff } from '#tests/helpers/family'
import { listAccesses } from '#tests/helpers/logs'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { createDraft, HOUR } from '#tests/helpers/timetables'

type Draft = Awaited<ReturnType<typeof createDraft>>

const at = (weekday: number, startMinute: number, week?: string) => ({ weekday, startMinute, week })

/**
 * Adds lessons to the draft, and returns them with a way to move them
 */
async function prepare(draft: Draft, patterns: object[]) {
  await draft.split(patterns)
  const lessons: any[] = await draft.list()
  const versionOf = (id: string) => Lesson.findOrFail(id).then(({ version }) => version)
  const describe = async (moves: [string, object | null][]) =>
    Promise.all(moves.map(async ([id, place]) => ({ id, version: await versionOf(id), place })))
  const send = async (...moves: [string, object | null][]) =>
    codeOf(draft.browser, 'POST', `${draft.url}/moves`, { moves: await describe(moves) })
  const move = async (...moves: [string, object | null][]) =>
    dataOf(draft.browser, 'POST', `${draft.url}/moves`, { moves: await describe(moves) })
  return { lessons, ids: lessons.map(({ id }) => id as string), send, move }
}

test.group('Lesson moves', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('place a lesson and say what is wrong', async ({ client, assert }) => {
    const draft = await createDraft(client)
    const { ids, move } = await prepare(draft, [{ ...HOUR, count: 2 }])
    const [first, second] = ids
    const placed = await move([first, at(1, 480)])
    assert.deepEqual(placed, { lessons: [{ id: first, version: 2 }], issues: [] })
    const { issues } = await move([second, at(1, 480)])
    assert.isTrue(issues.some(({ code }: any) => code === 'teacher_busy'))
    assert.isTrue(issues.some(({ code }: any) => code === 'pupils_busy'))
    assert.deepEqual(await dataOf(draft.browser, 'GET', `${draft.url}/issues`), issues)
    const saved = await Lesson.findOrFail(second)
    assert.containsSubset(saved.$attributes, { weekday: 1, startMinute: 480, endMinute: 535 })

    await move([second, null])
    assert.isEmpty(await dataOf(draft.browser, 'GET', `${draft.url}/issues`))
    const lines = await listAccesses()
    assert.isTrue(
      lines.some(({ action, targetId }) => action === 'timetable.build' && targetId === draft.id)
    )
  })

  test('are made all together, or not at all', async ({ client, assert }) => {
    const draft = await createDraft(client)
    const { ids, send, move } = await prepare(draft, [{ ...HOUR, count: 2 }])
    const [first, second] = ids
    await move([first, at(1, 480)], [second, at(2, 480)])
    assert.equal(await send([first, at(3, 480)], [second, at(3, 481)]), 'E_INVALID_PLACE')
    const stale = {
      moves: [
        { id: first, version: 2, place: at(3, 480) },
        { id: second, version: 1, place: null },
      ],
    }
    const code = await codeOf(draft.browser, 'POST', `${draft.url}/moves`, stale)
    assert.equal(code, 'E_CHANGED_MEANWHILE')
    const kept = await Lesson.findOrFail(first)
    assert.equal(kept.weekday, 1)
    await move([first, at(2, 480)], [second, at(1, 480)])
    const swapped = await Lesson.findOrFail(first)
    assert.equal(swapped.weekday, 2)
  })

  test('need a week for a lesson every other week, and only for it', async ({ client, assert }) => {
    const draft = await createDraft(client)
    const { lessons, send, move } = await prepare(draft, [HOUR, { ...HOUR, weeks: 'either' }])
    const every = lessons.find(({ weeks }) => weeks === 'all').id
    const either = lessons.find(({ weeks }) => weeks === 'either').id
    assert.equal(await send([either, at(1, 480)]), 'E_INVALID_PLACE')
    assert.equal(await send([every, at(1, 480, 'a')]), 'E_INVALID_PLACE')
    await move([either, at(1, 480, 'b')])
    const listed = await draft.list()
    const shown = listed.find(({ id }: any) => id === either)
    assert.equal(shown.placedWeek, 'b')
    await dataOf(draft.browser, 'PATCH', `/api/lessons/${either}`, { version: 2, weeks: 'a' })
    const after = await Lesson.findOrFail(either)
    assert.containsSubset(after.$attributes, { placedWeek: null, weekday: 1 })
    const change = { version: 3, weeks: 'either' }
    await dataOf(draft.browser, 'PATCH', `/api/lessons/${either}`, change)
    const again = await Lesson.findOrFail(either)
    assert.equal(again.placedWeek, 'a')
  })

  test('leave a locked lesson where it is', async ({ client, assert }) => {
    const draft = await createDraft(client)
    const { ids, send, move } = await prepare(draft, [HOUR])
    const [id] = ids
    const lock = (version: number, isLocked: boolean) =>
      codeOf(draft.browser, 'PATCH', `/api/lessons/${id}`, { version, isLocked })
    assert.equal(await lock(1, true), 'E_NOT_PLACED')
    await move([id, at(1, 480)])
    assert.isNull(await lock(2, true))
    assert.equal(await send([id, at(2, 480)]), 'E_LESSON_LOCKED')
    assert.isNull(await lock(3, false))
    assert.isNull(await send([id, at(2, 480)]))
  })

  test('refuse the lessons of another timetable', async ({ client, assert }) => {
    const draft = await createDraft(client)
    const { ids } = await prepare(draft, [HOUR])
    const { id: other } = await dataOf(draft.browser, 'POST', `${draft.year}/timetables`, {
      name: 'Other',
    })
    const moves = [{ id: ids[0], version: 1, place: at(1, 480) }]
    const code = await codeOf(draft.browser, 'POST', `/api/timetables/${other}/moves`, { moves })
    assert.equal(code, 'E_REFERENCE_NOT_FOUND')
  })
})

test.group('Lesson places', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('name the lesson in the way, and what could be exchanged', async ({ client, assert }) => {
    const draft = await createDraft(client)
    const { ids, move } = await prepare(draft, [{ ...HOUR, count: 3 }])
    const [first, second, third] = ids
    await move([first, at(1, 480)], [second, at(2, 480)])
    const get = (path: string) => dataOf(draft.browser, 'GET', path)
    const places = await get(`/api/lessons/${third}/places`)
    assert.lengthOf(places, 30)
    const [monday] = places
    assert.containsSubset(monday, { weekday: 1, startMinute: 480, week: null, state: 'impossible' })
    assert.isTrue(monday.issues.every(({ lessonIds }: any) => lessonIds.includes(first)))
    assert.lengthOf(
      places.filter(({ state }: any) => state === 'free'),
      28
    )
    const exchanges = await get(`/api/lessons/${first}/exchanges`)
    assert.deepEqual(exchanges, [{ lessonId: second, state: 'free', issues: [] }])
    const fillers = await get(`${draft.url}/fillers?weekday=3&startMinute=480`)
    assert.sameMembers(
      fillers.map(({ lessonId }: any) => lessonId),
      ids
    )
  })

  test('offer the rooms of the right type that are free', async ({ client, assert }) => {
    const draft = await createDraft(client)
    const site = await Site.create({ name: 'Principal' })
    const type = await RoomType.create({ name: 'Laboratoire' })
    const [labA, labB] = await Room.createMany([
      { siteId: site.id, name: 'Labo A' },
      { siteId: site.id, name: 'Labo B' },
      { siteId: site.id, name: 'B204' },
    ])
    for (const room of [labA, labB]) await room.related('types').attach([type.id])
    const { ids, move } = await prepare(draft, [{ ...HOUR, count: 2, roomTypeId: type.id }])
    const [first, second] = ids
    const roomsFor = async (id: string) => {
      const url = `/api/lessons/${id}/rooms?weekday=1&startMinute=480`
      const { roomIds } = await dataOf(draft.browser, 'GET', url)
      return roomIds
    }
    assert.deepEqual(await roomsFor(first), [labA.id, labB.id])
    await move([first, at(1, 480)])
    const moves = [{ id: first, version: 2, place: at(1, 480), roomIds: [labA.id] }]
    await dataOf(draft.browser, 'POST', `${draft.url}/moves`, { moves })
    assert.deepEqual(await roomsFor(second), [labB.id])
  })

  test('follow the links between lessons', async ({ client, assert }) => {
    const draft = await createDraft(client)
    const { ids, send, move } = await prepare(draft, [{ ...HOUR, count: 2 }])
    const [first, second] = ids
    const body = { kind: 'together', isRequired: true, lessonIds: [second, first] }
    const { id } = await dataOf(draft.browser, 'POST', `${draft.url}/links`, body)
    const { links } = await draft.read()
    assert.deepEqual(links, [{ id, ...body }])
    assert.equal(await send([first, at(1, 480)]), 'E_INVALID_PLACE')
    await move([first, at(1, 480)], [second, at(1, 480)])

    const copy = { name: 'Copie', fromId: draft.id }
    const { id: copyId } = await dataOf(draft.browser, 'POST', `${draft.year}/timetables`, copy)
    const copied = await draft.read(copyId)
    assert.lengthOf(copied.links, 1)
    assert.containsSubset(copied.links[0], { kind: 'together', isRequired: true })
    assert.notInclude(copied.links[0].lessonIds, first)

    const url = `/api/timetables/${copyId}/links`
    assert.equal(await codeOf(draft.browser, 'POST', url, body), 'E_REFERENCE_NOT_FOUND')
    assert.isNull(await codeOf(draft.browser, 'DELETE', `/api/lesson-links/${id}`))
    assert.isNull(await send([first, at(2, 480)]))
    const [left, ...others] = await LessonLink.all()
    assert.equal(left.timetableId, copyId)
    assert.isEmpty(others)
  })

  test('signal a chosen teacher who lost the course', async ({ client, assert }) => {
    const draft = await createDraft(client)
    const { ids } = await prepare(draft, [HOUR])
    const [id] = ids
    const change = { version: 1, teacherIds: [draft.martin.id] }
    await dataOf(draft.browser, 'PATCH', `/api/lessons/${id}`, change)
    const read = () => dataOf(draft.browser, 'GET', `${draft.url}/issues`)
    assert.isEmpty(await read())
    await Teaching.query().where('teacherId', draft.martin.id).delete()
    const [issue] = await read()
    const expected = { code: 'teacher_gone', level: 'required', targetId: draft.martin.id }
    assert.deepEqual(issue, { ...expected, lessonIds: [id] })
  })

  test('are closed to everybody but the management', async ({ client, assert }) => {
    const draft = await createDraft(client)
    const { ids } = await prepare(draft, [HOUR])
    const { browser } = await signInStaff(client, 'school_life')
    for (const path of ['places', 'exchanges', 'rooms?weekday=1&startMinute=480'])
      assert.equal(
        await codeOf(browser, 'GET', `/api/lessons/${ids[0]}/${path}`),
        'E_RIGHT_MISSING'
      )
    assert.equal(await codeOf(browser, 'GET', `${draft.url}/issues`), 'E_RIGHT_MISSING')
    assert.equal(await codeOf(browser, 'GET', `${draft.year}/rules`), 'E_RIGHT_MISSING')
  })
})
