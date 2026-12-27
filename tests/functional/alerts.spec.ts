import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import SecurityEvent from '#models/security_event'
import { goTo } from '#tests/helpers/days'
import { createDisplay, linkDisplay } from '#tests/helpers/displays'
import { signInStaff } from '#tests/helpers/family'
import { codeOf, dataOf, pick } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'

/**
 * A hall and a staff room, both linked, and somebody of the school life
 */
async function openSchool(client: ApiClient) {
  const hall = await createDisplay(client)
  const { browser } = hall.manager
  const staff = await linkDisplay(client, browser, { name: 'Salle des professeurs' })
  const cpe = await signInStaff(client, 'school_life')
  const readModels = () => dataOf(browser, 'GET', '/api/alert-models')
  const find = async (kind: string) =>
    await pick(readModels(), (got) => got.models.find((one: any) => one.kind === kind))
  const change = async (kind: string, values: object, by = browser) => {
    const { id, kind: _kind, ...model } = await find(kind)
    return codeOf(by, 'PUT', `/api/alert-models/${id}`, { ...model, ...values })
  }
  const start = async (kind: string, by = cpe.browser) => {
    const { id } = await find(kind)
    return codeOf(by, 'POST', '/api/alerts', { modelId: id })
  }
  const replace = async (kind: string) => {
    const { id: modelId } = await find(kind)
    const replaces = await pick(running(), (got) => got.id)
    return codeOf(cpe.browser, 'POST', '/api/alerts', { modelId, replaces })
  }
  const running = async () =>
    await pick(dataOf(cpe.browser, 'GET', '/api/alerts'), (got) => got.running)
  const end = async (by = browser) =>
    codeOf(by, 'POST', `/api/alerts/${await pick(running(), (got) => got?.id)}/end`)
  return { hall, staff, cpe, browser, readModels, find, change, start, replace, running, end }
}

test.group('Alerts', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('cannot start before their displays are chosen', async ({ client, assert }) => {
    const { hall, start, change, find } = await openSchool(client)
    assert.equal(await start('evacuate'), 'E_ALERT_WITHOUT_DISPLAY')
    assert.equal(await change('evacuate', { displayIds: [] }), 'E_ALERT_WITHOUT_DISPLAY')
    assert.isNull(await change('evacuate', { displayIds: [hall.id] }))
    assert.equal(await pick(find('over'), (got) => got.displayIds.length), 0)
    assert.isNull(await start('evacuate'))
  })

  test('show at once, come back quickly, and count once they are really drawn', async ({
    client,
    assert,
  }) => {
    const { hall, staff, start, change, running } = await openSchool(client)
    await change('evacuate', { displayIds: [hall.id, staff.id] })
    await start('evacuate')
    const response = await hall.screen.send('GET', '/api/display')
    const { alert } = response.body().data
    assert.equal(response.header('x-next-in'), '5')
    assert.containsSubset(alert, { state: 'running', color: 'red', isDrill: false })
    const shown = async () =>
      await pick(running(), (got) =>
        got.deliveries.filter((one: any) => one.shownAt).map((one: any) => one.displayId)
      )
    assert.deepEqual(await shown(), [])
    await hall.read(`?alert=${alert.id}`)
    assert.deepEqual(await shown(), [hall.id])
  })

  test('show even when nothing else can be read', async ({ client, assert, cleanup }) => {
    const { hall, staff, start, change } = await openSchool(client)
    await change('evacuate', { displayIds: [hall.id] })
    await start('evacuate')
    await db.rawQuery('alter table display_messages rename to broken_messages')
    cleanup(async () => {
      await db.rawQuery('alter table broken_messages rename to display_messages')
    })
    const response = await hall.screen.send('GET', '/api/display')
    const { alert, pages, digest } = response.body().data
    assert.equal(alert.state, 'running')
    assert.deepEqual(pages, [])
    assert.equal(response.header('x-next-in'), '5')
    const same = await hall.screen.send('GET', `/api/display?known=${digest}`)
    assert.equal(same.status(), 204)
    const other = await staff.screen.send('GET', '/api/display')
    assert.equal(other.status(), 500)
  })

  test('change nothing on the other displays during an intrusion', async ({ client, assert }) => {
    const { hall, staff, start, change, end } = await openSchool(client)
    const look = async () => {
      const response = await hall.screen.send('GET', '/api/display')
      const headers = Object.keys(response.headers()).sort()
      return [response.body().data, response.header('x-next-in'), response.status(), headers]
    }
    await change('intrusion', { displayIds: [staff.id] })
    const before = await look()
    await start('intrusion')
    assert.equal(await pick(staff.read(), (got) => got.alert.heading), 'Alerte intrusion')
    assert.deepEqual(await look(), before)
    await end()
    assert.deepEqual(await look(), before)
    assert.isNull(await pick(staff.read(), (got) => got.alert))
  })

  test('tell that they are over for five minutes, only where they were shown', async ({
    client,
    assert,
  }) => {
    const { hall, staff, start, change, end } = await openSchool(client)
    await change('drill', { displayIds: [hall.id] })
    await start('drill')
    assert.isTrue(await pick(hall.read(), (got) => got.alert.isDrill))
    await end()
    assert.containsSubset(await pick(hall.read(), (got) => got.alert), {
      state: 'over',
      color: 'green',
    })
    assert.isNull(await pick(staff.read(), (got) => got.alert))
    goTo('2026-10-01T10:05:30Z')
    assert.isNull(await pick(hall.read(), (got) => got.alert))
  })

  test('are ended by the management only, and never lent', async ({ client, assert }) => {
    const { hall, cpe, browser, start, change, end } = await openSchool(client)
    await change('shelter', { displayIds: [hall.id] })
    await start('shelter')
    assert.equal(await end(cpe.browser), 'E_RIGHT_MISSING')
    for (const action of ['alert.start', 'alert.end', 'alert.manage']) {
      const loan = {
        ...{ borrowerId: cpe.person.id, actions: [action] },
        ...{ from: '2026-10-01', until: '2026-10-02' },
      }
      assert.isNotNull(await codeOf(browser, 'POST', '/api/delegations', loan), action)
    }
    assert.isNull(await end())
  })

  test('start once when two people do it together', async ({ client, assert }) => {
    const { hall, cpe, browser, change, start } = await openSchool(client)
    await change('evacuate', { displayIds: [hall.id] })
    const codes = await Promise.all([start('evacuate', cpe.browser), start('evacuate', browser)])
    assert.sameMembers(codes, [null, 'E_ALERT_RUNNING'])
  })

  test('follow each other without an end, on every display that showed the former one', async ({
    client,
    assert,
  }) => {
    const { hall, staff, change, start, replace, end } = await openSchool(client)
    const headings = async () => [
      await pick(hall.read(), (got) => got.alert?.heading),
      await pick(staff.read(), (got) => got.alert?.heading),
    ]
    await change('shelter', { displayIds: [hall.id, staff.id] })
    await change('evacuate', { displayIds: [hall.id] })
    await start('shelter')
    assert.isNull(await replace('evacuate'))
    const order = 'Évacuez par la sortie la plus proche'
    assert.deepEqual(await headings(), [order, order])
    await end()
    assert.deepEqual(await headings(), ['Fin de l’alerte', 'Fin de l’alerte'])
    const { detail } = await SecurityEvent.findByOrFail('kind', 'alert_replaced')
    assert.equal(detail, 'Se mettre à l’abri → Évacuer')
  })

  test('leave the public displays as they are when an intrusion follows', async ({
    client,
    assert,
  }) => {
    const { hall, staff, browser, change, start, replace, running, end } = await openSchool(client)
    await change('shelter', { displayIds: [hall.id] })
    await change('intrusion', { displayIds: [staff.id] })
    await start('shelter')
    const before = await hall.read()
    assert.isNull(await replace('intrusion'))
    assert.deepEqual(await hall.read(), before)
    assert.equal(await pick(staff.read(), (got) => got.alert.heading), 'Alerte intrusion')
    assert.deepEqual(await pick(running(), (got) => got.keepingIds), [hall.id])
    const removal = await codeOf(browser, 'DELETE', `/api/displays/${hall.id}`)
    assert.equal(removal, 'E_ALERT_RUNNING')
    goTo('2026-10-01T11:00:00Z')
    await end()
    assert.equal(await pick(hall.read(), (got) => got.alert.state), 'over')
    assert.isNull(await pick(staff.read(), (got) => got.alert))
  })

  test('never give way to a drill, but take its place', async ({ client, assert }) => {
    const { hall, change, start, replace } = await openSchool(client)
    await change('drill', { displayIds: [hall.id] })
    await change('evacuate', { displayIds: [hall.id] })
    await start('drill')
    assert.isNull(await replace('evacuate'))
    assert.isFalse(await pick(hall.read(), (got) => got.alert.isDrill))
    assert.equal(await replace('drill'), 'E_ALERT_DRILL_REFUSED')
  })

  test('start even when the alert to replace has just ended', async ({ client, assert }) => {
    const { hall, cpe, change, start, find, running, end } = await openSchool(client)
    await change('shelter', { displayIds: [hall.id] })
    await change('evacuate', { displayIds: [hall.id] })
    await start('shelter')
    const replaces = await pick(running(), (got) => got.id)
    await end()
    const { id: modelId } = await find('evacuate')
    assert.isNull(await codeOf(cpe.browser, 'POST', '/api/alerts', { modelId, replaces }))
    const again = await codeOf(cpe.browser, 'POST', '/api/alerts', { modelId, replaces })
    assert.equal(again, 'E_ALERT_RUNNING')
  })

  test('keep the texts of their start: nothing can be set in the meantime', async ({
    client,
    assert,
  }) => {
    const { hall, start, change, end } = await openSchool(client)
    await change('evacuate', { displayIds: [hall.id] })
    await start('evacuate')
    assert.equal(await change('evacuate', { heading: 'Sortez' }), 'E_ALERT_RUNNING')
    await end()
    assert.isNull(await change('evacuate', { heading: 'Sortez' }))
    assert.isNull(await change('over', { heading: 'Terminé' }))
    assert.equal(await pick(hall.read(), (got) => got.alert.heading), 'Fin de l’alerte')
  })

  test('refuse the green of the end, and other words for a drill', async ({ client, assert }) => {
    const { hall, change, browser } = await openSchool(client)
    const displayIds = [hall.id]
    const wrong: [string, object][] = [
      ['evacuate', { displayIds, color: 'green' }],
      ['evacuate', { displayIds, icon: 'check-circle' }],
      ['drill', { displayIds, name: 'Test' }],
      ['drill', { displayIds, color: 'blue' }],
      ['over', { color: 'red' }],
      ['over', { displayIds }],
    ]
    for (const [kind, values] of wrong)
      assert.equal(await change(kind, values), 'E_ALERT_SETTING_FIXED', JSON.stringify(values))
    assert.isNull(await change('drill', { displayIds, heading: 'Sortez' }))
    const added = {
      ...{ name: 'Orage', heading: 'Restez à l’intérieur', text: null, icon: 'cloud-warning' },
      ...{ color: 'purple', minutes: null, displayIds },
    }
    const { id } = await dataOf(browser, 'POST', '/api/alert-models', added)
    assert.isNull(await codeOf(browser, 'DELETE', `/api/alert-models/${id}`))
  })

  test('cannot lose the models of the application', async ({ client, assert }) => {
    const { find, browser } = await openSchool(client)
    const { id } = await find('evacuate')
    const code = await codeOf(browser, 'DELETE', `/api/alert-models/${id}`)
    assert.equal(code, 'E_ALERT_SETTING_FIXED')
  })

  test('leave who did what in the log, with the former texts', async ({ client, assert }) => {
    const { hall, cpe, start, change, end } = await openSchool(client)
    await change('evacuate', { displayIds: [hall.id], heading: 'Sortez' })
    await start('evacuate')
    await end()
    const detail = async (kind: any) => SecurityEvent.findByOrFail('kind', kind)
    const changed = await detail('alert_model_changed')
    const started = await detail('alert_started')
    const ended = await detail('alert_ended')
    assert.match(changed.detail!, /sortie la plus proche.*→.*Sortez.*Hall/)
    assert.equal(started.actorId, cpe.person.id)
    assert.equal(ended.detail, 'Évacuer')
  })

  test('show even on a display that is off', async ({ client, assert }) => {
    const { hall, start, change } = await openSchool(client)
    const { pages } = await hall.describe()
    await hall.save(pages, { onFromMinute: 0, onUntilMinute: 60 })
    await change('evacuate', { displayIds: [hall.id] })
    await start('evacuate')
    const content = await hall.read()
    assert.isTrue(content.isOff)
    assert.equal(content.alert.state, 'running')
  })
})
