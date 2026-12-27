import { randomUUID } from 'node:crypto'
import { test } from '@japa/runner'
import router from '@adonisjs/core/services/router'
import testUtils from '@adonisjs/core/services/test_utils'
import Person from '#models/person'
import Room from '#models/room'
import { TestBrowser } from '#tests/helpers/browser'
import { createRoom, goTo, MONDAY, publishDay } from '#tests/helpers/days'
import { createDisplay, linkDisplay, pageOf } from '#tests/helpers/displays'
import { signInStaff } from '#tests/helpers/family'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { renewSession } from '#tests/helpers/signed_in'

const TODAY = { kind: 'absent_teachers', settings: { span: 'today' } }

test.group('Displays | safety', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('open nothing else with their token, even under the name of a session', async ({
    client,
    assert,
  }) => {
    const { screen } = await createDisplay(client)
    const token = screen.cookies.get('gadia_display')!
    const thief = new TestBrowser(client)
    thief.cookies.set('gadia_session', token)
    const routes = Object.values(router.toJSON())
      .flat()
      .filter(({ pattern, middleware }) => {
        const rule = [...middleware.all()].find((item: any) => item.name === 'access') as any
        return !pattern.startsWith('/api/test/') && !['public', 'display'].includes(rule?.args)
      })
    assert.isAbove(routes.length, 100)
    for (const { methods, pattern } of routes) {
      const url = pattern.replace(/:\w+/g, randomUUID())
      for (const browser of [screen, thief]) {
        const response = await browser.send(methods[0] as 'GET', url)
        assert.equal(response.status(), 401, `${methods[0]} ${pattern}`)
        thief.cookies.set('gadia_session', token)
      }
    }
  }).timeout(60_000)

  test('refuse the session of a person', async ({ client, assert }) => {
    const { browser } = await signInStaff(client, 'management')
    const session = browser.cookies.get('gadia_session')!
    assert.equal(await codeOf(browser, 'GET', '/api/display'), 'E_DISPLAY_UNLINKED')
    browser.cookies.set('gadia_display', session)
    assert.equal(await codeOf(browser, 'GET', '/api/display'), 'E_DISPLAY_UNLINKED')
  })

  test('never tell a pupil, a reason, nor a teacher who was not asked for', async ({
    client,
    assert,
  }) => {
    const day = await publishDay(client)
    await createRoom('B201')
    const rooms = await Room.all()
    const roomIds = rooms.map(({ id }) => id)
    goTo(`${MONDAY}T07:30:00Z`)
    await renewSession(client, day.browser, day.manager.id)
    await renewSession(client, day.school.browser, day.school.person.id)
    await day.declare(day.martin.id, { reason: 'Hospital' })
    const floor = await linkDisplay(client, day.browser)
    const others = ['day_changes', 'next_dates', 'messages'].map((kind) => pageOf({ kind }))
    const lessons = { roomIds, hours: 3, showsTeachers: false }
    const saved = await floor.save([
      pageOf({ kind: 'room_lessons', settings: lessons }),
      pageOf({ kind: 'free_rooms', settings: { siteId: null } }),
      ...others,
    ])
    assert.isNull(saved)
    const discreet = JSON.stringify(await floor.read())
    for (const { firstName, lastName } of await Person.all())
      for (const name of [firstName, lastName]) assert.notInclude(discreet, `"${name}`)

    assert.isNull(await floor.save([pageOf(TODAY)]))
    const open = JSON.stringify(await floor.read())
    assert.include(open, 'Claire')
    assert.notInclude(open, 'Hospital')
    for (const { firstName } of [day.paul, day.lea, day.pupilOfMartin])
      assert.notInclude(open, firstName)
  })

  test('show the absent teachers only when the management wants it', async ({ client, assert }) => {
    const { manager, save, url } = await createDisplay(client)
    const { browser: admin } = await signInStaff(client, 'admin')
    assert.equal(await save([pageOf(TODAY)], {}, admin), 'E_DISPLAY_ABSENCES')
    assert.isNull(await save([pageOf(TODAY)], {}, manager.browser))
    assert.isNull(await save([pageOf(TODAY)], { theme: 'dark' }, admin))
    const draft = {
      ...{ place: null, roomId: null, orientation: 'landscape', theme: 'light', isStill: false },
      ...{ darkFromMinute: null, darkUntilMinute: null, academy: null },
      ...{ showsTeachers: false, onFromMinute: null, onUntilMinute: null, pages: [pageOf(TODAY)] },
    }
    const seen = async (browser: TestBrowser) => {
      const { pages } = await dataOf(browser, 'POST', `${url}/preview`, draft)
      return pages[0].panels.length
    }
    assert.deepEqual([await seen(manager.browser), await seen(admin)], [1, 0])
  })

  test('are managed and written only by the roles that can', async ({ client, assert }) => {
    const cpe = await signInStaff(client, 'school_life')
    const admin = await signInStaff(client, 'admin')
    const supervisor = await signInStaff(client, 'supervisor')
    const refusals = async ({ browser }: { browser: TestBrowser }) => [
      await codeOf(browser, 'GET', '/api/displays'),
      await codeOf(browser, 'GET', '/api/display-messages'),
    ]
    assert.deepEqual(await refusals(cpe), ['E_RIGHT_MISSING', null])
    assert.deepEqual(await refusals(admin), [null, 'E_RIGHT_MISSING'])
    assert.deepEqual(await refusals(supervisor), ['E_RIGHT_MISSING', 'E_RIGHT_MISSING'])
  })
})
