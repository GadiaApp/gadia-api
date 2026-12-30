import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import ClosedPeriod from '#models/closed_period'
import DisplayImage from '#models/display_image'
import DisplayPanel from '#models/display_panel'
import SchoolYear from '#models/school_year'
import SecurityEvent from '#models/security_event'
import DisplayPurge from '#services/displays/display_purge'
import { TestBrowser } from '#tests/helpers/browser'
import { createRoom, goTo, MONDAY, publishDay } from '#tests/helpers/days'
import {
  createDisplay,
  HALL,
  linkDisplay,
  messageOf,
  pageOf,
  urgentOf,
} from '#tests/helpers/displays'
import { signInStaff } from '#tests/helpers/family'
import { codeOf, dataOf, pick } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { renewSession } from '#tests/helpers/signed_in'
import { createStructure } from '#tests/helpers/people'

const PNG = Buffer.from('89504e470d0a1a0a00000000', 'hex')
const MESSAGES = { kind: 'messages' }

const setUp = (group: any) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)
}

test.group('Displays | link', (group) => {
  setUp(group)

  test('opens the content once somebody has typed the code', async ({ client, assert }) => {
    const { manager, screen, read, describe } = await createDisplay(client)
    const content = await read()
    assert.equal(content.display.name, 'Hall')
    assert.lengthOf(content.pages, 1)
    assert.isTrue(await pick(describe(), (got) => got.isOnline))
    assert.equal(await codeOf(screen, 'POST', '/api/display/code'), 'E_DISPLAY_LINKED')
    const event = await SecurityEvent.findByOrFail('kind', 'display_linked')
    assert.deepEqual([event.actorId, event.detail], [manager.person.id, 'Hall'])
  })

  test('refuses a code that was used, that is too old, or invented', async ({ client, assert }) => {
    const { browser } = await signInStaff(client, 'admin')
    const link = (code: string) =>
      codeOf(browser, 'POST', '/api/displays', {
        ...{ code, name: 'Hall', place: null, kind: 'hall', roomId: null },
      })
    const ask = () => dataOf(new TestBrowser(client), 'POST', '/api/display/code')
    const { code } = await ask()
    assert.match(code, /^[2-9A-Z]{4}-[2-9A-Z]{4}$/)
    assert.isNull(await link(` ${code.toLowerCase().replace('-', ' ')}`))
    assert.equal(await link(code), 'E_DISPLAY_CODE')
    assert.equal(await link('ABCD-EFGH'), 'E_DISPLAY_CODE')
    const { code: old } = await ask()
    goTo('2026-10-01T10:11:00Z')
    assert.equal(await link(old), 'E_DISPLAY_CODE')
  })

  test('limits the codes that wait, all addresses together', async ({ client, assert }) => {
    await db.rawQuery(
      `insert into display_requests (id, code_hash, token_hash, expires_at, created_at, updated_at)
       select gen_random_uuid(), n::text, n::text, ?, now(), now() from generate_series(1, 500) n`,
      ['2026-10-01T10:05:00Z']
    )
    const ask = () => codeOf(new TestBrowser(client), 'POST', '/api/display/code')
    assert.equal(await ask(), 'E_TOO_MANY_ATTEMPTS')
    goTo('2026-10-01T10:06:00Z')
    assert.isNull(await ask())
  })

  test('stops at once when the display is removed, which can be linked again', async ({
    client,
    assert,
  }) => {
    const { manager, screen, url } = await createDisplay(client)
    assert.deepEqual(await dataOf(manager.browser, 'DELETE', url), { emptyAlerts: [] })
    assert.equal(await codeOf(screen, 'GET', '/api/display'), 'E_DISPLAY_UNLINKED')
    assert.isEmpty(await dataOf(manager.browser, 'GET', '/api/displays'))
    assert.isNull(await codeOf(screen, 'POST', '/api/display/code'))
  })
})

test.group('Displays | pages', (group) => {
  setUp(group)

  test('answers nothing while nothing changes, except the hour and the next reading', async ({
    client,
    assert,
  }) => {
    const { screen, read, save } = await createDisplay(client)
    const { digest } = await read()
    goTo('2026-10-01T10:00:30Z')
    const same = await screen.send('GET', `/api/display?known=${digest}`)
    same.assertStatus(204)
    assert.equal(same.header('x-next-in'), '30')
    assert.match(same.header('x-server-time')!, /^2026-10-01T10:00:3/)
    await save([pageOf(MESSAGES)], { theme: 'dark' })
    const changed = await read(`?known=${digest}`)
    assert.equal(changed.display.theme, 'dark')
  })

  test('refuses a page that cannot be drawn', async ({ client, assert }) => {
    const { save } = await createDisplay(client)
    const lessons = { roomIds: [], hours: 2, showsTeachers: false }
    const wrong = {
      'no page': [],
      'missing panel': [pageOf(MESSAGES, { layout: 'two' })],
      'wrong settings': [pageOf({ kind: 'room_lessons', settings: lessons })],
      'unknown image': [
        pageOf({
          kind: 'image',
          settings: {
            imageId: crypto.randomUUID(),
            alt: 'A',
            heading: null,
            text: null,
            until: null,
          },
        }),
      ],
      'range without hours': [pageOf(MESSAGES, { moment: 'range' })],
      'page of another display': [pageOf(MESSAGES, { id: crypto.randomUUID() })],
    }
    for (const [label, pages] of Object.entries(wrong))
      assert.equal(await save(pages), 'E_DISPLAY_CONTENT', label)
    const nine = Array.from({ length: 9 }, () => pageOf(MESSAGES))
    assert.equal(await save(nine), 'VALIDATION_ERROR')
  })

  test('never lose their last one, even without the application', async ({ client, assert }) => {
    const { id } = await createDisplay(client)
    await assert.rejects(
      () => db.from('display_pages').where('display_id', id).delete(),
      /from one to eight pages/
    )
  })

  test('are left out when empty or out of their hours, but one always stays', async ({
    client,
    assert,
  }) => {
    const { manager, save, read, describe } = await createDisplay(client)
    const night = { moment: 'range', fromMinute: 1200, untilMinute: 1300 }
    const [dates, messages] = [{ kind: 'next_dates' }, MESSAGES]
    await createStructure()
    await ClosedPeriod.create({
      schoolYearId: await pick(SchoolYear.firstOrFail(), (got) => got.id),
      ...{ name: 'Toussaint', kind: 'holidays', startsOn: '2026-10-17', endsOn: '2026-11-01' },
    })
    await save([
      pageOf(messages),
      pageOf(dates),
      pageOf(dates, { moment: 'afternoon' }),
      pageOf(dates, night),
    ])
    const { pages } = await describe()
    const shown = async () => await pick(read(), (got) => got.pages.map(({ id }: any) => id))
    assert.deepEqual(await shown(), [pages[1].id])
    goTo('2026-10-01T12:00:00Z')
    assert.deepEqual(await shown(), [pages[1].id, pages[2].id])
    await dataOf(manager.browser, 'POST', '/api/display-messages', messageOf())
    assert.deepEqual(await shown(), [pages[0].id, pages[1].id, pages[2].id])

    await save([pageOf(MESSAGES, night), pageOf(messages, night)])
    assert.lengthOf(await pick(read(), (got) => got.pages), 1)
  })

  test('keep the others when the settings of a panel became unreadable', async ({
    client,
    assert,
  }) => {
    const { save, read } = await createDisplay(client)
    await save([pageOf([{ kind: 'next_dates' }, MESSAGES])])
    const panel = await DisplayPanel.findByOrFail('position', 1)
    await panel.merge({ kind: 'former_kind' }).save()
    const { pages } = await read()
    assert.deepEqual(
      pages[0].panels.map(({ kind }: any) => kind),
      ['broken', 'messages']
    )
  })

  test('refuse a change made from an old version', async ({ client, assert }) => {
    const { save } = await createDisplay(client)
    assert.isNull(await save([pageOf(MESSAGES)]))
    assert.equal(await save([pageOf(MESSAGES)], { version: 1 }), 'E_CHANGED_MEANWHILE')
  })

  test('stay black out of the hours of the display', async ({ client, assert }) => {
    const { save, read } = await createDisplay(client)
    await save([pageOf(MESSAGES)], { onFromMinute: 660, onUntilMinute: 1080 })
    const night = await read()
    assert.deepEqual([night.isOff, night.pages], [true, []])
    goTo('2026-10-01T11:00:00Z')
    assert.isFalse(await pick(read(), (got) => got.isOff))
  })

  test('turn off by hand, then go back to their hours', async ({ client, assert }) => {
    const { id, manager, save, read } = await createDisplay(client)
    await save([pageOf(MESSAGES)])
    const turn = (power: string) =>
      codeOf(manager.browser, 'POST', '/api/displays/power', { displayIds: [id], power })
    const isOff = async () => await pick(read(), (got) => got.isOff)
    await turn('off')
    assert.isTrue(await isOff())
    await turn('auto')
    assert.isFalse(await isOff())
    const { detail } = await SecurityEvent.query()
      .where({ kind: 'display_switched' })
      .orderBy('createdAt')
      .firstOrFail()
    assert.equal(detail, 'off → Hall')
  })

  test('become dark between two hours, even past midnight', async ({ client, assert }) => {
    const { save, read } = await createDisplay(client)
    const hours = { theme: 'hours', darkFromMinute: 1080, darkUntilMinute: 480 }
    assert.isNull(await save([pageOf(MESSAGES)], hours))
    const shown: string[] = []
    for (const time of ['01T17:59', '01T18:00', '02T03:00', '02T07:59', '02T08:00']) {
      goTo(`2026-10-${time}:00Z`)
      shown.push(await pick(read(), (got) => got.display.theme))
    }
    assert.deepEqual(shown, ['light', 'dark', 'dark', 'dark', 'light'])
  })

  test('refuse a way to become dark without its own settings', async ({ client, assert }) => {
    const { save } = await createDisplay(client)
    const wrong = [
      { theme: 'hours' },
      { theme: 'hours', darkFromMinute: 480, darkUntilMinute: 480 },
      { theme: 'sun' },
      { theme: 'sun', academy: 'lyon', darkFromMinute: 0, darkUntilMinute: 60 },
      { theme: 'light', academy: 'lyon' },
    ]
    for (const values of wrong)
      assert.equal(
        await save([pageOf(MESSAGES)], values),
        'E_DISPLAY_CONTENT',
        JSON.stringify(values)
      )
    assert.isNull(await save([pageOf(MESSAGES)], { theme: 'sun', academy: 'lyon' }))
  })

  test('show a picture until its last day, then forget its file', async ({ client, assert }) => {
    const { manager, save, read, screen } = await createDisplay(client)
    const send = (content: Buffer) =>
      manager.browser.upload('POST', '/api/display-images', 'image', content, 'a.png')
    const refused = await send(Buffer.from('<svg/>'))
    assert.equal(refused.body().error.code, 'E_IMAGE_KIND')
    const { id } = await pick(send(PNG), (got) => got.body().data)
    const settings = { imageId: id, alt: 'Affiche', heading: null, text: null, until: '2026-10-02' }
    assert.isNull(await save([pageOf({ kind: 'image', settings }), pageOf(MESSAGES)]))
    const { image } = await pick(read(), (got) => got.pages[0].panels[0])
    const opened = await screen.send('GET', image.url)
    assert.equal(opened.header('content-type'), 'image/png')
    goTo('2026-10-03T10:00:00Z')
    await renewSession(client, manager.browser, manager.person.id)
    assert.isNull((await pick(read(), (got) => got.pages[0].panels[0].image)) ?? null)
    await new DisplayPurge().run()
    assert.isNotNull(await DisplayImage.find(id))
    await save([pageOf(MESSAGES)])
    await new DisplayPurge().run()
    assert.isNull(await DisplayImage.find(id))
  })

  test('are drawn before they are saved', async ({ client, assert }) => {
    const { manager, url, describe } = await createDisplay(client)
    const draft = { ...HALL, pages: [pageOf(MESSAGES), pageOf({ kind: 'next_dates' })] }
    const { pages } = await dataOf(manager.browser, 'POST', `${url}/preview`, draft)
    assert.lengthOf(pages, 2)
    assert.lengthOf(await pick(describe(), (got) => got.pages), 1)
  })
})

test.group('Displays | messages', (group) => {
  setUp(group)

  test('show on their displays, from their start to their end', async ({ client, assert }) => {
    const hall = await createDisplay(client)
    const other = await linkDisplay(client, hall.manager.browser, { name: 'Étage' })
    const school = await signInStaff(client, 'school_life')
    const write = (values: object) =>
      codeOf(school.browser, 'POST', '/api/display-messages', messageOf(values))
    assert.isNull(await write({ displayIds: [other.id], startMinute: 660, endsOn: '2026-10-01' }))
    const shown = async () => [
      await pick(hall.read(), (got) => got.messages.header.length),
      await pick(other.read(), (got) => got.messages.header.length),
    ]
    assert.deepEqual(await shown(), [0, 0])
    goTo('2026-10-01T11:00:00Z')
    assert.deepEqual(await shown(), [0, 1])
    goTo('2026-10-01T18:00:00Z')
    assert.deepEqual(await shown(), [0, 0])

    await codeOf(hall.manager.browser, 'DELETE', other.url)
    assert.deepEqual(await pick(hall.read(), (got) => got.messages.header), [])
    assert.equal(await write({ displayIds: [other.id] }), 'E_DISPLAY_NOT_FOUND')
  })

  test('need a start and an end that make sense', async ({ client, assert }) => {
    const { manager } = await createDisplay(client)
    const write = (values: object) =>
      codeOf(manager.browser, 'POST', '/api/display-messages', values)
    const wrong = {
      'without end': messageOf({ endsOn: null, endMinute: null }),
      'reversed': messageOf({ startsOn: '2026-10-09' }),
      'already over': messageOf({ startsOn: '2026-09-01', endsOn: '2026-09-02' }),
      'urgent with an end': urgentOf({ endsOn: '2026-10-08', endMinute: 0 }),
    }
    for (const [label, values] of Object.entries(wrong))
      assert.equal(await write(values), 'E_DISPLAY_MESSAGE_DATES', label)
    assert.equal(await write(messageOf({ text: 'a'.repeat(281) })), 'VALIDATION_ERROR')
  })

  test('that are urgent end when somebody stops them', async ({ client, assert }) => {
    const { manager, read } = await createDisplay(client)
    const url = '/api/display-messages'
    const { id } = await dataOf(manager.browser, 'POST', url, urgentOf())
    assert.equal(await pick(read(), (got) => got.messages.urgent.id), id)
    assert.isNull(await codeOf(manager.browser, 'POST', `${url}/${id}/stop`))
    assert.isNull(await pick(read(), (got) => got.messages.urgent))
    assert.equal(
      await codeOf(manager.browser, 'POST', `${url}/${id}/stop`),
      'E_DISPLAY_MESSAGE_OVER'
    )
    const { messages } = await dataOf(manager.browser, 'GET', url)
    assert.equal(messages[0].state, 'over')
  })

  test('that are urgent end by themselves in the evening', async ({ client, assert }) => {
    const usual = await createDisplay(client)
    const early = await linkDisplay(client, usual.manager.browser)
    await early.save([pageOf(MESSAGES)], { onFromMinute: 420, onUntilMinute: 1080 })
    await dataOf(usual.manager.browser, 'POST', '/api/display-messages', urgentOf())
    const shown = async () => [
      (await pick(usual.read(), (got) => got.messages.urgent)) !== null,
      (await pick(early.read(), (got) => got.messages.urgent)) !== null,
    ]
    assert.deepEqual(await shown(), [true, true])
    goTo('2026-10-01T18:30:00Z')
    assert.deepEqual(await shown(), [true, false])
    goTo('2026-10-01T20:00:00Z')
    assert.deepEqual(await shown(), [false, false])
    goTo('2026-10-02T10:00:00Z')
    assert.deepEqual(await shown(), [false, false])
  })
})

test.group('Displays | lessons', (group) => {
  setUp(group)

  /**
   * Maths at eight and English at nine are in B201. The clock is at half past seven.
   */
  async function openFloor(client: any) {
    const day = await publishDay(client)
    const room = await createRoom('B201')
    const other = await createRoom('B202')
    const maths = await day.lessonOf(day.courses.maths.id)
    const english = await day.lessonOf(day.courses.english.id)
    goTo(`${MONDAY}T07:30:00Z`)
    await renewSession(client, day.browser, day.manager.id)
    await renewSession(client, day.school.browser, day.school.person.id)
    for (const lesson of [maths, english])
      assertDone(await day.act('PUT', lesson, 'rooms', { roomIds: [room.id] }))
    const floor = await linkDisplay(client, day.browser)
    const panel = (kind: string, settings: object = {}) => floor.save([pageOf({ kind, settings })])
    const content = async () => await pick(floor.read(), (got) => got.pages[0].panels[0])
    return { day, room, other, maths, english, floor, panel, content }
  }

  function assertDone(code: string | null) {
    if (code) throw new Error(code)
  }

  const boardOf = (roomIds: string[], showsTeachers = false) =>
    ['room_lessons', { roomIds, hours: 3, showsTeachers }] as const

  test('follow a cancellation, a move and the end of an hour', async ({ client, assert }) => {
    const { day, room, other, maths, english, panel, content } = await openFloor(client)
    await panel(...boardOf([room.id, other.id]))
    const lines = async () =>
      await pick(content(), (got) =>
        got.lessons.map((one: any) => [
          one.subject,
          one.roomId === room.id ? 'B201' : 'B202',
          one.isCancelled,
        ])
      )
    assert.deepEqual(await lines(), [
      ['Mathématiques', 'B201', false],
      ['Anglais', 'B201', false],
    ])
    assertDone(await day.act('PUT', english, 'rooms', { roomIds: [other.id] }))
    assertDone(await day.act('PUT', maths, 'cancellation'))
    assert.deepEqual(await lines(), [
      ['Mathématiques', 'B201', true],
      ['Anglais', 'B202', false],
    ])
    goTo(`${MONDAY}T08:55:00Z`)
    assert.deepEqual(await lines(), [['Anglais', 'B202', false]])
    const { hours } = await content()
    assert.deepEqual(
      hours.map(({ startMinute }: any) => startMinute),
      [540, 610, 670]
    )
  })

  test('name a teacher only when asked, and never a hidden group', async ({ client, assert }) => {
    const { day, room, panel, content } = await openFloor(client)
    const { classB } = day
    await panel(...boardOf([room.id]))
    const [discreet] = await pick(content(), (got) => got.lessons)
    assert.deepEqual([discreet.groups, discreet.teachers], [['2de B'], []])
    await classB.refresh()
    await dataOf(day.browser, 'PATCH', `/api/groups/${classB.id}`, { isHiddenOnDisplays: true })
    await panel(...boardOf([room.id], true))
    const [open] = await pick(content(), (got) => got.lessons)
    assert.deepEqual([open.groups, open.teachers], [[null], ['Claire Martin']])
  })

  test('list the changes that were decided, and no other', async ({ client, assert }) => {
    const { day, maths, english, panel, content } = await openFloor(client)
    await panel('day_changes')
    const kinds = async () =>
      await pick(content(), (got) =>
        got.changes.map(({ subject, change }: any) => [subject, change])
      )
    assert.deepEqual(await kinds(), [
      ['Mathématiques', 'room'],
      ['Anglais', 'room'],
    ])
    await day.declare(day.martin.id, { reason: 'Hospital' })
    assert.deepEqual(await kinds(), [['Anglais', 'room']])
    assertDone(await day.act('PUT', maths, 'cancellation'))
    assertDone(await day.act('PUT', english, 'place', { day: MONDAY, startMinute: 810 }))
    assert.deepEqual(await kinds(), [
      ['Mathématiques', 'cancelled'],
      ['Anglais', 'moved'],
    ])
    goTo(`${MONDAY}T09:30:00Z`)
    assert.deepEqual(await kinds(), [['Anglais', 'moved']])
  })

  test('say that nothing changes, but only while lessons are left', async ({ client, assert }) => {
    const { day, floor } = await openFloor(client)
    for (const course of [day.courses.maths, day.courses.english])
      assertDone(await day.act('POST', await day.lessonOf(course.id), 'restore'))
    const settings = { roomIds: [await pick(createRoom('B203'), ({ id }) => id)] }
    await floor.save([
      pageOf({ kind: 'day_changes' }),
      pageOf({ kind: 'room_lessons', settings: { ...settings, hours: 2, showsTeachers: false } }),
    ])
    const kinds = async () => {
      const { pages } = await floor.read()
      return pages.map(({ panels }: any) => panels[0].kind)
    }
    assert.deepEqual(await kinds(), ['day_changes', 'room_lessons'])
    await dataOf(day.browser, 'POST', '/api/display-messages', messageOf({ endsOn: '2026-10-30' }))
    await floor.save([pageOf({ kind: 'day_changes' }), pageOf(MESSAGES)])
    goTo(`${MONDAY}T18:00:00Z`)
    assert.deepEqual(await kinds(), ['messages'])
  })

  test('leave free only the rooms that are open to the pupils', async ({ client, assert }) => {
    const { day, room, other, panel, content } = await openFloor(client)
    await panel('free_rooms', { siteId: null })
    goTo(`${MONDAY}T08:10:00Z`)
    assert.deepEqual(await pick(content(), (got) => got.rooms), [])
    for (const { id } of [room, other])
      await dataOf(day.browser, 'PATCH', `/api/rooms/${id}`, { isOpenToPupils: true })
    const names = async () =>
      await pick(content(), (got) => got.rooms.map((one: any) => [one.name, one.untilMinute]))
    assert.deepEqual(await names(), [['B202', null]])
    goTo(`${MONDAY}T08:56:00Z`)
    assert.deepEqual(await names(), [
      ['B201', 540],
      ['B202', null],
    ])
    assert.isTrue(await pick(content(), (got) => got.isOpen))
    for (const time of ['T00:24:00Z', 'T20:00:00Z']) {
      goTo(`${MONDAY}${time}`)
      assert.deepEqual(await names(), [])
      assert.isFalse(await pick(content(), (got) => got.isOpen))
    }
  })

  test('never call free a room that is booked, nor say why', async ({ client, assert }) => {
    const { day, room, other, panel, floor } = await openFloor(client)
    await dataOf(day.browser, 'PATCH', `/api/rooms/${other.id}`, { isOpenToPupils: true })
    const book = (values: object) =>
      dataOf(day.browser, 'POST', '/api/bookings', {
        roomId: other.id,
        title: 'Conseil de discipline',
        kind: 'booking',
        startsOn: MONDAY,
        startMinute: 610,
        endsOn: MONDAY,
        endMinute: 665,
        ...values,
      })
    await panel('free_rooms', { siteId: null })
    goTo(`${MONDAY}T08:10:00Z`)
    await book({})
    const untils = async () =>
      await pick(floor.read(), (got) =>
        got.pages[0].panels[0].rooms.map(({ untilMinute }: any) => untilMinute)
      )
    assert.deepEqual(await untils(), [610])
    goTo(`${MONDAY}T08:15:00Z`)
    await panel(...boardOf([room.id, other.id]))
    const board = await floor.read()
    assert.notInclude(JSON.stringify(board), 'discipline')
    const [{ taken }] = board.pages[0].panels
    assert.deepEqual(taken, [
      { roomId: other.id, kind: 'booking', startMinute: 610, endMinute: 665 },
    ])
    const door = await linkDisplay(client, day.browser, { kind: 'door', roomId: other.id })
    const { door: content } = await door.read()
    assert.deepEqual(content.taken, [{ kind: 'booking', startMinute: 610, endMinute: 665 }])
    await panel('free_rooms', { siteId: null })
    goTo(`${MONDAY}T10:20:00Z`)
    assert.deepEqual(await untils(), [])
  })

  test('tell at a door where they went', async ({ client, assert }) => {
    const { day, room, other, english } = await openFloor(client)
    await db.rawQuery(
      `insert into lesson_rooms (lesson_id, room_id) select lesson_id, ? from occurrences where id = ?`,
      [room.id, english.id]
    )
    const door = await linkDisplay(client, day.browser, { kind: 'door', roomId: room.id })
    await dataOf(day.browser, 'POST', '/api/display-messages', messageOf({ endsOn: '2026-10-30' }))
    assertDone(await day.act('PUT', english, 'rooms', { roomIds: [other.id] }))
    const { door: content, messages, pages } = await door.read()
    assert.deepEqual([messages.header, pages], [[], []])
    assert.deepEqual(
      content.lessons.map((one: any) => [one.subject, one.left?.rooms ?? null]),
      [
        ['Mathématiques', null],
        ['Anglais', ['B202']],
      ]
    )
  })

  test('tell what happens between them', async ({ client, assert }) => {
    const { floor } = await openFloor(client)
    const momentAt = async (time: string) => {
      goTo(time)
      const { moment } = await floor.read()
      return moment && [moment.kind, moment.next?.day, moment.next?.minute]
    }
    assert.isNull(await momentAt(`${MONDAY}T07:30:00Z`))
    assert.isNull(await momentAt(`${MONDAY}T08:57:00Z`))
    assert.deepEqual(await momentAt(`${MONDAY}T10:00:00Z`), ['break', MONDAY, 610])
    assert.deepEqual(await momentAt(`${MONDAY}T12:30:00Z`), ['meal', MONDAY, 810])
    assert.deepEqual(await momentAt(`${MONDAY}T16:00:00Z`), ['over', '2026-10-06', 480])
    assert.deepEqual(await momentAt('2026-10-10T10:00:00Z'), ['over', '2026-10-12', 480])
    await ClosedPeriod.create({
      schoolYearId: await pick(SchoolYear.firstOrFail(), (got) => got.id),
      ...{ name: 'Toussaint', kind: 'holidays', startsOn: '2026-10-17', endsOn: '2026-11-01' },
    })
    assert.deepEqual(await momentAt('2026-10-20T10:00:00Z'), ['holidays', '2026-11-02', 480])
  })

  test('know of holidays written today once they have begun, not before', async ({
    client,
    assert,
  }) => {
    const { floor } = await openFloor(client)
    await ClosedPeriod.create({
      schoolYearId: await pick(SchoolYear.firstOrFail(), (got) => got.id),
      ...{ name: 'Toussaint', kind: 'holidays', startsOn: '2026-10-06', endsOn: '2026-10-18' },
      shownAt: DateTime.fromISO('2026-10-07T05:00:00Z'),
    })
    const next = async () =>
      await pick(floor.read(), (got) => [got.moment.kind, got.moment.next.day])
    goTo(`${MONDAY}T16:00:00Z`)
    assert.deepEqual(await next(), ['over', '2026-10-06'])
    goTo('2026-10-06T16:00:00Z')
    assert.deepEqual(await next(), ['holidays', '2026-10-19'])
  })

  test('stay off when the school is closed, unless somebody turns them on for the day', async ({
    client,
    assert,
  }) => {
    const { day, floor } = await openFloor(client)
    await ClosedPeriod.create({
      schoolYearId: await pick(SchoolYear.firstOrFail(), (got) => got.id),
      ...{ name: 'Fériés', kind: 'public_holiday', startsOn: '2026-10-08', endsOn: '2026-10-09' },
    })
    const isOff = async () => await pick(floor.read(), (got) => got.isOff)
    assert.isFalse(await isOff())
    goTo('2026-10-06T08:00:00Z')
    assert.isFalse(await isOff(), 'an open day without any lesson')
    goTo('2026-10-08T08:00:00Z')
    assert.isTrue(await isOff())
    await renewSession(client, day.browser, day.manager.id)
    const wanted = { displayIds: [floor.id], power: 'on' }
    assert.isNull(await codeOf(day.browser, 'POST', '/api/displays/power', wanted))
    assert.isFalse(await isOff())
    assert.deepEqual(await pick(floor.describe(), (got) => got.power), {
      isOff: false,
      reason: 'manual',
    })
    goTo('2026-10-09T08:00:00Z')
    await renewSession(client, day.browser, day.manager.id)
    assert.deepEqual(await pick(floor.describe(), (got) => got.power), {
      isOff: true,
      reason: 'closed',
    })
    goTo('2026-10-10T08:00:00Z')
    assert.isTrue(await isOff())
    goTo('2026-10-12T08:00:00Z')
    assert.isFalse(await isOff())
  })
})
