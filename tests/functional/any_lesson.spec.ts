import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Lesson from '#models/lesson'
import RoomType from '#models/room_type'
import type { TestBrowser } from '#tests/helpers/browser'
import { createRoom, MONDAY, publishDay } from '#tests/helpers/days'
import { signInStaff } from '#tests/helpers/family'
import { lendRights } from '#tests/helpers/loans'
import { codeOf, dataOf, pick } from '#tests/helpers/requests'
import { at, entry, finish, openRollCall, sending, separateLevels } from '#tests/helpers/roll_calls'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'

const TUESDAY = '2026-10-06'

const read = (browser: TestBrowser, { id }: { id: string }) =>
  dataOf(browser, 'GET', `/api/occurrences/${id}`)

const refusalOf = (browser: TestBrowser, id: string) =>
  codeOf(browser, 'GET', `/api/occurrences/${id}`)

/**
 * What a lesson of a timetable offers until its roll call
 */
const EVERYTHING = ['rooms', 'teachers', 'move', 'hours', 'join', 'note', 'cancel']

const actionsOf = (browser: TestBrowser, lesson: { id: string }) =>
  pick(read(browser, lesson), ({ actions }) => actions as string[])

test.group('Any lesson | reading', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('an ordinary lesson can be opened without any absence', async ({ client, assert }) => {
    const day = await publishDay(client)
    const maths = await day.lessonOf(day.courses.maths.id)
    const found = await read(day.school.browser, maths)
    assert.containsSubset(found.lesson, {
      id: maths.id,
      date: MONDAY,
      startMinute: 480,
      version: maths.version,
      pupilCount: 2,
      hasBegun: false,
      isCalled: false,
      isOuting: false,
    })
    assert.deepEqual(found.actions, EVERYTHING)
    assert.isNull(found.shownAt)
  })

  test('a cancelled lesson can only be restored', async ({ client, assert }) => {
    const day = await publishDay(client)
    const maths = await day.lessonOf(day.courses.maths.id)
    assert.isNull(await day.act('PUT', maths, 'cancellation'))
    assert.deepEqual(await actionsOf(day.school.browser, maths), ['restore'])
  })

  test('a moved lesson can also be restored', async ({ client, assert }) => {
    const day = await publishDay(client)
    const maths = await day.lessonOf(day.courses.maths.id)
    assert.isNull(await day.act('PUT', maths, 'place', { day: MONDAY, startMinute: 670 }))
    const actions = await actionsOf(day.school.browser, maths)
    assert.deepEqual(actions, [...EVERYTHING, 'restore'])
  })

  test('a lesson that has begun is only corrected by the management', async ({
    client,
    assert,
  }) => {
    const day = await openRollCall(client)
    const { lesson, actions } = await read(day.school.browser, day.maths)
    assert.isTrue(lesson.hasBegun)
    assert.isEmpty(actions)
    assert.deepEqual(await actionsOf(day.browser, day.maths), EVERYTHING)
  })

  test('a lent right does not correct the past', async ({ client, assert }) => {
    const day = await openRollCall(client)
    await lendRights(day.manager.id, day.ines.id, 'timetable.change')
    const browser = await signInAs(client, day.ines.id)
    assert.isEmpty(await actionsOf(browser, day.maths))
  })

  test('a lesson with a roll call only changes its room', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const pupils = [entry(day.lea.id), entry(day.pupilOfMartin.id)]
    await finish(day.teacher, day.maths.id, sending(pupils))
    const { lesson, actions } = await read(day.browser, day.maths)
    assert.isTrue(lesson.isCalled)
    assert.deepEqual(actions, ['rooms', 'note'])
  })

  test('a lesson moved out of the past is not sent back there', async ({ client, assert }) => {
    const day = await publishDay(client)
    const maths = await day.lessonOf(day.courses.maths.id)
    assert.isNull(await day.act('PUT', maths, 'place', { day: TUESDAY, startMinute: 480 }))
    at('08:10')
    const { browser: staff } = await signInStaff(client, 'school_life')
    const { browser: manager } = await signInStaff(client, 'management')
    assert.deepEqual(await actionsOf(staff, maths), EVERYTHING)
    assert.equal(await day.act('POST', maths, 'restore', {}, staff), 'E_LESSON_BEGUN')
    assert.include(await actionsOf(manager, maths), 'restore')
  })

  test('nothing changes once the year is over', async ({ client, assert }) => {
    const day = await publishDay(client)
    const maths = await day.lessonOf(day.courses.maths.id)
    at('10:00', '2027-09-15')
    const { browser } = await signInStaff(client, 'management')
    assert.isEmpty(await actionsOf(browser, maths))
  })

  test('a change of the evening tells when it will show', async ({ client, assert }) => {
    const day = await publishDay(client)
    const maths = await day.lessonOf(day.courses.maths.id)
    at('20:30', '2026-10-02')
    const { browser } = await signInStaff(client, 'school_life')
    const { shownAt } = await read(browser, maths)
    assert.equal(new Date(shownAt).toISOString(), '2026-10-05T07:00:00.000Z')
  })
})

test.group('Any lesson | reach', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('a lesson of another level is not found', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const { second, first } = await separateLevels(day)
    const { browser: near } = await signInStaff(client, 'school_life', [second.id])
    const { browser: far } = await signInStaff(client, 'school_life', [first.id])
    assert.isNull(await refusalOf(near, day.maths.id))
    assert.equal(await refusalOf(far, day.maths.id), 'E_LESSON_NOT_FOUND')
    assert.equal(await refusalOf(near, day.classB.id), 'E_LESSON_NOT_FOUND')
  })

  test('those who cannot change lessons are refused', async ({ client, assert }) => {
    const day = await openRollCall(client)
    const pupil = await signInAs(client, day.lea.id)
    for (const browser of [day.teacher, pupil]) {
      const response = await browser.send('GET', `/api/occurrences/${day.maths.id}`)
      assert.equal(response.status(), 403)
    }
  })
})

test.group('Any lesson | rooms', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  async function setup(client: Parameters<typeof publishDay>[0]) {
    const day = await publishDay(client)
    const maths = await day.lessonOf(day.courses.maths.id)
    const lab = await createRoom('Labo 1')
    await createRoom('B204')
    const type = await RoomType.create({ name: 'Laboratoire' })
    await lab.related('types').attach([type.id])
    const list = async () => {
      const url = `/api/occurrences/${maths.id}/rooms`
      const { rooms } = await dataOf(day.school.browser, 'GET', url)
      return rooms.map(({ name, capacity, hasRightType }: any) => [name, capacity, hasRightType])
    }
    return { maths, type, list }
  }

  test('free rooms tell whether they have the type of the lesson', async ({ client, assert }) => {
    const { maths, type, list } = await setup(client)
    await Lesson.query().where({ id: maths.lessonId }).update({ roomTypeId: type.id })
    assert.deepEqual(await list(), [
      ['B204', null, false],
      ['Labo 1', null, true],
    ])
  })

  test('every room suits a lesson without a type', async ({ client, assert }) => {
    const { list } = await setup(client)
    assert.deepEqual(await list(), [
      ['B204', null, true],
      ['Labo 1', null, true],
    ])
  })
})
