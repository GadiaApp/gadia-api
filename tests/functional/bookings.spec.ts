import { test } from '@japa/runner'
import type { ApiClient } from '@japa/api-client'
import testUtils from '@adonisjs/core/services/test_utils'
import Equipment from '#models/equipment'
import type { TestBrowser } from '#tests/helpers/browser'
import { createRoom, MONDAY, publishDay } from '#tests/helpers/days'
import { signInStaff } from '#tests/helpers/family'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { at, separateLevels } from '#tests/helpers/roll_calls'
import { onSchoolDay } from '#tests/helpers/school_day'
import { renewSession, signInAs } from '#tests/helpers/signed_in'

async function setup(client: ApiClient) {
  const day = await publishDay(client)
  const room = await createRoom('B204')
  const martin = await signInAs(client, day.martin.id)
  const zoe = await signInAs(client, day.zoe.id)
  const bodyOf = (values: object = {}) => ({
    roomId: room.id,
    title: 'Exposés',
    kind: 'booking',
    startsOn: MONDAY,
    startMinute: 780,
    endsOn: MONDAY,
    endMinute: 835,
    ...values,
  })
  const ask = (browser: TestBrowser, values?: object) =>
    dataOf(browser, 'POST', '/api/bookings', bodyOf(values))
  const refuse = (browser: TestBrowser, values?: object) =>
    codeOf(browser, 'POST', '/api/bookings', bodyOf(values))
  const list = async (browser: TestBrowser) => {
    const url = `/api/bookings?from=${MONDAY}&to=${MONDAY}`
    const { bookings } = await dataOf(browser, 'GET', url)
    return bookings.map(({ state }: any) => state) as string[]
  }
  const decide = (id: string, isAccepted: boolean, browser = day.school.browser) =>
    codeOf(browser, 'PUT', `/api/bookings/${id}/decision`, { version: 1, isAccepted })
  const remove = (browser: TestBrowser, id: string) =>
    codeOf(browser, 'DELETE', `/api/bookings/${id}`)
  return { day, room, martin, zoe, ask, refuse, list, decide, remove }
}

test.group('Bookings', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('a teacher asks, and only counts once accepted', async ({ client, assert }) => {
    const { day, martin, zoe, ask, refuse, list, decide } = await setup(client)
    const first = await ask(martin)
    const second = await ask(zoe)
    assert.equal(first.state, 'asked')
    assert.deepEqual(await list(martin), ['asked'])
    assert.lengthOf(await list(day.school.browser), 2)
    assert.equal(await decide(first.id, true, martin), 'E_BOOKING_NOT_FOUND')
    assert.isNull(await decide(first.id, true))
    assert.equal(await decide(first.id, false), 'E_CHANGED_MEANWHILE')
    assert.equal(await decide(second.id, true), 'E_BOOKING_CLASH')
    assert.isNull(await decide(second.id, false))
    assert.sameMembers(await list(zoe), ['accepted', 'refused'])
    assert.equal(await refuse(zoe), 'E_BOOKING_CLASH')
  })

  test('a lesson and a booking never have the same room', async ({ client, assert }) => {
    const { day, room, martin, ask, refuse, decide } = await setup(client)
    const maths = await day.lessonOf(day.courses.maths.id)
    const english = await day.lessonOf(day.courses.english.id)
    assert.isNull(await day.act('PUT', maths, 'rooms', { roomIds: [room.id] }))
    const hour = { startMinute: 500, endMinute: 520 }
    assert.equal(await refuse(martin, hour), 'E_BOOKING_CLASH')
    const later = await ask(martin, { startMinute: 540, endMinute: 595 })
    assert.isNull(await decide(later.id, true))
    const roomIds = [room.id]
    assert.equal(await day.act('PUT', english, 'rooms', { roomIds }), 'E_LESSON_CLASH')
  })

  test('the timetables of the rooms show what is accepted, and only them', async ({
    client,
    assert,
  }) => {
    const { day, room, martin, ask, decide } = await setup(client)
    const { id } = await ask(martin)
    const read = async (path: string) => {
      const url = `/api/${path}?from=${MONDAY}&to=${MONDAY}`
      const { bookings } = await dataOf(day.school.browser, 'GET', url)
      return bookings.map((one: any) => [one.title, one.room.name, one.startMinute])
    }
    assert.isEmpty(await read(`rooms/${room.id}/schedule`))
    assert.isNull(await decide(id, true))
    const shown = [['Exposés', 'B204', 780]]
    assert.deepEqual(await read(`rooms/${room.id}/schedule`), shown)
    assert.deepEqual(await read('schedules'), shown)
    assert.isEmpty(await read(`groups/${day.classB.id}/schedule`))
    const other = await createRoom('B205')
    assert.isEmpty(await read(`rooms/${other.id}/schedule`))
  })

  test('a closed room leaves its lessons to be settled', async ({ client, assert }) => {
    const { day, room, martin, ask, refuse, remove } = await setup(client)
    const maths = await day.lessonOf(day.courses.maths.id)
    assert.isNull(await day.act('PUT', maths, 'rooms', { roomIds: [room.id] }))
    const works = { kind: 'closure', title: 'Travaux', startMinute: 0, endsOn: '2026-10-30' }
    assert.equal(await refuse(martin, works), 'E_BOOKING_NOT_FOUND')
    const { id } = await ask(day.school.browser, works)
    const { pending, closures } = await day.readDay()
    assert.deepEqual(pending[0].closedRoomIds, [room.id])
    assert.equal(closures[0].title, 'Travaux')
    assert.isNull(await remove(day.school.browser, id))
    const after = await day.readDay()
    assert.isEmpty(after.pending)
  })

  test('equipment is booked apart from the rooms', async ({ client, assert }) => {
    const { day, martin, zoe, ask, refuse, decide } = await setup(client)
    const trolley = await Equipment.create({ name: 'Portables 1' })
    const thing = { roomId: undefined, equipmentId: trolley.id }
    const { id } = await ask(martin, thing)
    assert.isNull(await decide(id, true))
    assert.equal(await refuse(zoe, thing), 'E_BOOKING_CLASH')
    const url = `/api/bookings/free?day=${MONDAY}&startMinute=780&endMinute=835`
    const free = await dataOf(zoe, 'GET', url)
    assert.isEmpty(free.equipment)
    assert.lengthOf(free.rooms, 1)
    const works = { ...thing, kind: 'closure' }
    assert.equal(await refuse(day.school.browser, works), 'E_REFERENCE_NOT_FOUND')
  })

  test('nobody removes what a colleague asked, nor what is over', async ({ client, assert }) => {
    const { day, martin, zoe, ask, refuse, remove } = await setup(client)
    const { id } = await ask(martin)
    assert.equal(await remove(zoe, id), 'E_BOOKING_NOT_FOUND')
    assert.equal(await refuse(martin, { endsOn: '2026-10-06' }), 'E_BOOKING_PERIOD')
    at('14:00')
    await renewSession(client, martin, day.martin.id)
    assert.equal(await remove(martin, id), 'E_BOOKING_PERIOD')
    assert.equal(await refuse(martin), 'E_BOOKING_PERIOD')
  })

  test('somebody limited to some levels asks like a teacher', async ({ client, assert }) => {
    const { day, ask, decide } = await setup(client)
    const { second } = await separateLevels(day as any)
    const { browser } = await signInStaff(client, 'school_life', [second.id])
    const { id, state } = await ask(browser)
    assert.equal(state, 'asked')
    assert.equal(await decide(id, true, browser), 'E_BOOKING_NOT_FOUND')
  })
})
