import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import ClosedPeriod from '#models/closed_period'
import Lesson from '#models/lesson'
import WeekKind from '#models/week_kind'
import { signInStaff } from '#tests/helpers/family'
import { listAccesses } from '#tests/helpers/logs'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import {
  createDraft,
  HOUR,
  mondayAfter,
  placeLesson,
  publishDraft,
  SLOTS,
} from '#tests/helpers/timetables'

test.group('Slots of the days', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('are replaced together, from the version that was read', async ({ client, assert }) => {
    const { browser, year, yearId } = await createDraft(client)
    const url = `${year}/slots`
    const read = async () => {
      const { version, stepsPerHour, insideStarts, slots } = await dataOf(browser, 'GET', url)
      return { version, stepsPerHour, insideStarts, slots }
    }
    const whole = { stepsPerHour: 1, insideStarts: 'uneven' }
    const said = SLOTS.map((slot) => ({ ...slot, canStartInside: false }))
    assert.deepEqual(await read(), { version: 2, ...whole, slots: said })
    const slots = SLOTS.slice(0, 6)
    assert.equal(await codeOf(browser, 'PUT', url, { version: 1, slots }), 'E_CHANGED_MEANWHILE')
    assert.deepEqual(await dataOf(browser, 'PUT', url, { version: 2, slots }), { unplaced: 0 })
    assert.deepEqual(await read(), { version: 3, ...whole, slots: said.slice(0, 6) })
    const lines = await listAccesses()
    assert.isTrue(
      lines.some(({ action, targetId }) => action === 'structure.manage' && targetId === yearId)
    )
  })

  test('are refused when they cross or go backwards', async ({ client, assert }) => {
    const { browser, year } = await createDraft(client)
    const [slot] = SLOTS
    const send = (...slots: object[]) =>
      codeOf(browser, 'PUT', `${year}/slots`, { version: 2, slots })
    assert.equal(await send(slot, { ...slot, startMinute: 500 }), 'E_INVALID_SLOTS')
    assert.equal(await send({ ...slot, endMinute: slot.startMinute }), 'E_INVALID_SLOTS')
    assert.equal(await send({ ...slot, weekday: 8 }), 'VALIDATION_ERROR')
    assert.equal(await send({ ...slot, endMinute: 1441 }), 'VALIDATION_ERROR')
  })

  test('never move a lesson without saying it', async ({ client, assert }) => {
    const { browser, year, split, read } = await createDraft(client)
    await split([
      { ...HOUR, count: 3 },
      { ...HOUR, slotCount: 2 },
    ])
    const { lessons } = await read()
    const double = lessons.find(({ slotCount }: any) => slotCount === 2)
    const [kept, lost] = lessons.filter(({ slotCount }: any) => slotCount === 1)
    await placeLesson(kept.id, 480, 535)
    await placeLesson(lost.id, 870, 925)
    await placeLesson(double.id, 540, 665)

    const url = `${year}/slots`
    const slots = SLOTS.filter(({ startMinute }) => startMinute !== 870).map((slot) =>
      slot.startMinute === 540 ? { ...slot, hasBreakAfter: true } : slot
    )
    const refused = await browser.send('PUT', url, { version: 2, slots })
    assert.containsSubset(refused.body().error, { code: 'E_LESSONS_OFF_GRID', count: 2 })
    const same = await dataOf(browser, 'GET', url)
    assert.equal(same.version, 2)
    assert.lengthOf(await Lesson.query().whereNotNull('weekday'), 3)

    const accepted = { version: 2, slots, acceptsUnplaced: true }
    assert.deepEqual(await dataOf(browser, 'PUT', url, accepted), { unplaced: 2 })
    const placed = await Lesson.query().whereNotNull('weekday')
    assert.deepEqual(
      placed.map(({ id }) => id),
      [kept.id]
    )
    const moved = await Lesson.findOrFail(lost.id)
    assert.isFalse(moved.isLocked)
    assert.equal(moved.version, 2)
  })

  test('are read by the staff and changed by the management', async ({ client, assert }) => {
    const { year } = await createDraft(client)
    const { browser } = await signInStaff(client, 'school_life')
    await dataOf(browser, 'GET', `${year}/slots`)
    await dataOf(browser, 'GET', `${year}/weeks`)
    const slots = { version: 2, slots: [] }
    assert.equal(await codeOf(browser, 'PUT', `${year}/slots`, slots), 'E_RIGHT_MISSING')
    assert.equal(await codeOf(browser, 'GET', `${year}/week-proposal`), 'E_RIGHT_MISSING')
  })
})

test.group('Steps of an hour', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  async function setup(client: Parameters<typeof createDraft>[0]) {
    const draft = await createDraft(client)
    const url = `${draft.year}/slots`
    const cut = async (stepsPerHour: number, values: object = {}) => {
      const { version } = await dataOf(draft.browser, 'GET', url)
      const slots = SLOTS.map((slot) => ({ ...slot, canStartInside: slot.startMinute === 540 }))
      const response = await draft.browser.send('PUT', url, {
        version,
        slots,
        stepsPerHour,
        ...values,
      })
      return response.body().error ?? null
    }
    const lengths = async () => {
      const lessons = await draft.list()
      return lessons.map((one: any) => [one.slotCount, one.startMinute, one.endMinute])
    }
    return { ...draft, cut, lengths }
  }

  test('keep every lesson in its place, at its length', async ({ client, assert }) => {
    const { split, list, cut, lengths } = await setup(client)
    await split([{ ...HOUR, slotCount: 2, countedMinutes: 120 }])
    const [{ id }] = await list()
    await placeLesson(id, 480, 595)
    assert.isNull(await cut(2))
    assert.deepEqual(await lengths(), [[4, 480, 595]])
    assert.isNull(await cut(4))
    assert.deepEqual(await lengths(), [[8, 480, 595]])
    assert.isNull(await cut(1))
    assert.deepEqual(await lengths(), [[2, 480, 595]])
  })

  test('hold a lesson of an hour and a half, which then keeps them', async ({ client, assert }) => {
    const { browser, url, split, list, cut, lengths } = await setup(client)
    assert.isNull(await cut(2))
    await split([{ ...HOUR, slotCount: 3, countedMinutes: 90 }])
    const [{ id, version }] = await list()
    const places = await dataOf(browser, 'GET', `/api/lessons/${id}/places`)
    const stateAt = (startMinute: number) =>
      places.find((one: any) => one.weekday === 1 && one.startMinute === startMinute)
    assert.equal(stateAt(480).state, 'free')
    assert.equal(stateAt(510).state, 'free')
    const place = { weekday: 1, startMinute: 480 }
    await dataOf(browser, 'POST', `${url}/moves`, { moves: [{ id, version, place }] })
    assert.deepEqual(await lengths(), [[3, 480, 570]])
    assert.containsSubset(await cut(1), { code: 'E_LESSONS_TOO_FINE', count: 1 })
  })

  test('let lessons start inside an hour as the school says', async ({ client, assert }) => {
    const { browser, year, split, list, cut } = await setup(client)
    await cut(2)
    await split([
      { ...HOUR, slotCount: 2 },
      { ...HOUR, slotCount: 3, countedMinutes: 90 },
    ])
    const startsOf = async (slotCount: number) => {
      const lessons = await list()
      const lesson = lessons.find((one: any) => one.slotCount === slotCount)
      const places = await dataOf(browser, 'GET', `/api/lessons/${lesson.id}/places`)
      return places
        .filter(({ weekday, issues }: any) => {
          return weekday === 1 && !issues.some(({ code }: any) => code === 'start')
        })
        .map(({ startMinute }: any) => startMinute)
        .filter((startMinute: number) => startMinute < 600)
    }
    assert.deepEqual(await startsOf(2), [480, 540, 570])
    assert.deepEqual(await startsOf(3), [480, 510, 540, 570])
    assert.isNull(await cut(2, { insideStarts: 'never' }))
    assert.deepEqual(await startsOf(3), [480, 540, 570])
    assert.isNull(await cut(2, { insideStarts: 'always' }))
    assert.deepEqual(await startsOf(2), [480, 510, 540, 570])
    const read = await dataOf(browser, 'GET', `${year}/slots`)
    assert.equal(read.insideStarts, 'always')
    assert.isFalse(read.slots.some(({ canStartInside }: any) => canStartInside))
  })

  test('show whole hours to those who read a timetable', async ({ client, assert }) => {
    const { browser, classB, split, id, list, cut } = await setup(client)
    await cut(2)
    await split([{ ...HOUR, slotCount: 4, countedMinutes: 120 }])
    const [lesson] = await list()
    await publishDraft(browser, id, [{ id: lesson.id, weekday: 1, startMinute: 480 }])
    const week = 'from=2026-10-05&to=2026-10-11'
    const read = await dataOf(browser, 'GET', `/api/groups/${classB.id}/schedule?${week}`)
    assert.lengthOf(read.slots, SLOTS.length)
    assert.containsSubset(read.lessons, [{ startMinute: 480, endMinute: 595 }])
    const { places } = await dataOf(
      browser,
      'GET',
      `/api/occurrences/${read.lessons[0].id}/places?from=2026-10-05&to=2026-10-05`
    )
    const starts = places.map(({ startMinute }: any) => startMinute)
    assert.include(starts, 570)
    assert.notInclude(starts, 510)
  })

  test('are only changed by those who build, once there are lessons', async ({
    client,
    assert,
  }) => {
    const { year, split } = await setup(client)
    const { browser } = await signInStaff(client, 'admin')
    const body = { slots: SLOTS, stepsPerHour: 2 }
    const send = (version: number) => codeOf(browser, 'PUT', `${year}/slots`, { version, ...body })
    assert.isNull(await send(2))
    await split([{ ...HOUR, slotCount: 2 }])
    assert.equal(
      await codeOf(browser, 'PUT', `${year}/slots`, { version: 3, ...body, stepsPerHour: 4 }),
      'E_HOURS_USED_BY_LESSONS'
    )
    assert.isNull(await send(3))
  })
})

test.group('Weeks A and B', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('alternate from the first days, and go on after the holidays', async ({
    client,
    assert,
  }) => {
    const { browser, year, yearId } = await createDraft(client)
    const closure = { schoolYearId: yearId, name: 'Toussaint', kind: 'holidays' as const }
    await ClosedPeriod.create({ ...closure, startsOn: '2026-10-17', endsOn: '2026-11-01' })
    const weeks = await dataOf(browser, 'GET', `${year}/week-proposal`)
    const kinds = Object.fromEntries(weeks.map(({ monday, kind }: any) => [monday, kind]))
    assert.equal(weeks[0].monday, '2026-08-31')
    assert.equal(kinds['2026-08-31'], 'a')
    assert.equal(kinds['2026-09-07'], 'b')
    assert.equal(kinds['2026-10-12'], 'a')
    assert.isNull(kinds['2026-10-19'])
    assert.isNull(kinds['2026-10-26'])
    assert.equal(kinds['2026-11-02'], 'b')
    assert.isNull(await WeekKind.first())
  })

  test('keep their letter in a week with a single open day', async ({ client, assert }) => {
    const { browser, year, yearId } = await createDraft(client)
    const closure = { schoolYearId: yearId, name: 'Pont', kind: 'bridge' as const }
    await ClosedPeriod.create({ ...closure, startsOn: '2026-09-07', endsOn: '2026-09-10' })
    const read = async () => {
      const weeks = await dataOf(browser, 'GET', `${year}/week-proposal`)
      return weeks[1]
    }
    assert.deepEqual(await read(), { monday: '2026-09-07', kind: 'b', isOpen: true })
    const slots = SLOTS.filter(({ weekday }) => weekday < 5)
    await dataOf(browser, 'PUT', `${year}/slots`, { version: 2, slots })
    assert.deepEqual(await read(), { monday: '2026-09-07', kind: null, isOpen: false })
  })

  test('are saved as the school wants, inside the year', async ({ client, assert }) => {
    const { browser, year } = await createDraft(client)
    const url = `${year}/weeks`
    const before = await dataOf(browser, 'GET', url)
    assert.isTrue(before.weeks.every(({ kind }: any) => kind === null))
    const save = (monday: string, version = 1) =>
      codeOf(browser, 'PUT', url, { version, weeks: [{ monday, kind: 'b' }] })
    assert.equal(await save('2026-09-08'), 'E_OUT_OF_YEAR')
    assert.equal(await save('2027-09-06'), 'E_OUT_OF_YEAR')
    assert.isNull(await save('2026-08-31'))
    assert.equal(await save('2026-08-31'), 'E_CHANGED_MEANWHILE')
    const { weeks, version } = await dataOf(browser, 'GET', url)
    assert.equal(version, 2)
    assert.deepEqual(weeks[0], { monday: '2026-08-31', kind: 'b', isOpen: true })
    assert.equal(weeks[1].monday, mondayAfter('2026-08-31', 1))

    await dataOf(browser, 'PATCH', year, { startsOn: '2026-09-07' })
    assert.isNull(await WeekKind.first())
  })
})
