import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Room from '#models/room'
import { TestBrowser } from '#tests/helpers/browser'
import { createRoom, goTo } from '#tests/helpers/days'
import { createDisplay, linkDisplay, pageOf, urgentOf } from '#tests/helpers/displays'
import { signInStaff } from '#tests/helpers/family'
import { lendRights } from '#tests/helpers/loans'
import { codeOf, dataOf, pick } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'

const absences = (span: 'today' | 'week') => pageOf({ kind: 'absent_teachers', settings: { span } })
const SHARED = '198.51.100.7'

test.group('Displays | limits', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('keep reading, and alerts keep starting, when an address asks too much', async ({
    client,
    assert,
  }) => {
    const { manager, screen } = await createDisplay(client)
    const from = { 'X-Forwarded-For': SHARED }
    const flood = new TestBrowser(client, SHARED)
    for (let count = 0; count < 6; count++) await flood.send('GET', '/api')
    assert.equal(await pick(flood.send('GET', '/api'), (got) => got.status()), 429)
    const read = await screen.send('GET', '/api/display', undefined, from)
    assert.equal(read.status(), 200)
    const alerts = await manager.browser.send('GET', '/api/alerts', undefined, from)
    assert.equal(alerts.status(), 200)
    flood.cookies.set('gadia_display', 'invented')
    assert.equal(await pick(flood.send('GET', '/api/display'), (got) => got.status()), 429)
  })

  test('never turn on the absent teachers with a lent right', async ({ client, assert }) => {
    const { manager, save } = await createDisplay(client)
    const cpe = await signInStaff(client, 'school_life')
    await lendRights(manager.person.id, cpe.person.id, 'display.manage')
    assert.isNull(await save([pageOf({ kind: 'next_dates' })], {}, cpe.browser))
    assert.equal(await save([absences('today')], {}, cpe.browser), 'E_DISPLAY_ABSENCES')
  })

  test('never let an administrator widen the absences to the week', async ({ client, assert }) => {
    const { save } = await createDisplay(client)
    const { browser: admin } = await signInStaff(client, 'admin')
    assert.isNull(await save([absences('today')]))
    assert.equal(await save([absences('week')], {}, admin), 'E_DISPLAY_ABSENCES')
    assert.isNull(await save([absences('week')]))
    assert.isNull(await save([absences('today')], {}, admin))
  })

  test('do not bring back an evening message on the next day', async ({ client, assert }) => {
    const { manager, save, read } = await createDisplay(client)
    const hours = { onFromMinute: 420, onUntilMinute: 1080 }
    await save([pageOf({ kind: 'messages' })], hours)
    goTo('2026-10-01T18:30:00Z')
    await dataOf(manager.browser, 'POST', '/api/display-messages', urgentOf())
    const { displays } = await dataOf(manager.browser, 'GET', '/api/display-messages')
    assert.isTrue(displays[0].isOff)
    goTo('2026-10-02T08:00:00Z')
    assert.isNull(await pick(read(), (got) => got.messages.urgent))
  })

  test('show the empty state of a page that is out of its hours', async ({ client, assert }) => {
    const { save, read } = await createDisplay(client)
    const settings = { roomIds: [await pick(createRoom('B201'), ({ id }) => id)], hours: 2 }
    const kinds = [
      { kind: 'room_lessons', settings: { ...settings, showsTeachers: false } },
      { kind: 'absent_teachers', settings: { span: 'today' } },
    ]
    await save([pageOf(kinds, { moment: 'afternoon' })])
    const [lessons, absent] = await pick(read(), (got) => got.pages[0].panels)
    assert.deepEqual([lessons.rooms, lessons.lessons, absent.absences], [[], [], []])
  })

  test('let a room be deleted once its door is removed', async ({ client, assert }) => {
    const { browser } = await signInStaff(client, 'management')
    const room = await createRoom('B201')
    const door = await linkDisplay(client, browser, { kind: 'door', roomId: room.id })
    assert.equal(await codeOf(browser, 'DELETE', `/api/rooms/${room.id}`), 'E_IN_USE')
    await dataOf(browser, 'DELETE', door.url)
    assert.isNull(await codeOf(browser, 'DELETE', `/api/rooms/${room.id}`))
    assert.isNull(await Room.find(room.id))
  })
})

test.group('Alerts | displays', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  async function open(client: any) {
    const hall = await createDisplay(client)
    const { browser } = hall.manager
    const floor = await linkDisplay(client, browser, { name: 'Étage' })
    const { models } = await dataOf(browser, 'GET', '/api/alert-models')
    const start = async (kind: string, displayIds: string[]) => {
      const { id, kind: _kind, ...model } = models.find((one: any) => one.kind === kind)
      await dataOf(browser, 'PUT', `/api/alert-models/${id}`, { ...model, displayIds })
      return pick(dataOf(browser, 'POST', '/api/alerts', { modelId: id }), (got) => got.id)
    }
    const end = (id: string) => dataOf(browser, 'POST', `/api/alerts/${id}/end`)
    const state = () => pick(hall.read(), (got) => got.alert?.state ?? null)
    return { hall, floor, browser, start, end, state }
  }

  test('do not say that an alert is over while another one runs', async ({ client, assert }) => {
    const { hall, floor, start, end, state } = await open(client)
    await end(await start('drill', [hall.id]))
    assert.equal(await state(), 'over')
    const id = await start('evacuate', [floor.id])
    assert.isNull(await state())
    await end(id)
    assert.equal(await state(), 'over')
    await start('intrusion', [floor.id])
    assert.equal(await state(), 'over')
  })

  test('keep their displays, and tell which ones have none left', async ({ client, assert }) => {
    const { hall, floor, browser, start, end } = await open(client)
    const id = await start('intrusion', [floor.id])
    assert.equal(await codeOf(browser, 'DELETE', floor.url), 'E_ALERT_RUNNING')
    await end(id)
    assert.deepEqual(await dataOf(browser, 'DELETE', floor.url), { emptyAlerts: ['Intrusion'] })
    assert.deepEqual(await dataOf(browser, 'DELETE', hall.url), { emptyAlerts: [] })
  })
})
