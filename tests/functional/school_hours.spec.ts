import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import ClosedPeriod from '#models/closed_period'
import Lesson from '#models/lesson'
import WeekKind from '#models/week_kind'
import { signInStaff } from '#tests/helpers/family'
import { listAccesses } from '#tests/helpers/logs'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { createDraft, HOUR, mondayAfter, placeLesson, SLOTS } from '#tests/helpers/timetables'

test.group('Slots of the days', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('are replaced together, from the version that was read', async ({ client, assert }) => {
    const { browser, year, yearId } = await createDraft(client)
    const url = `${year}/slots`
    assert.deepEqual(await dataOf(browser, 'GET', url), { version: 2, slots: SLOTS })
    const slots = SLOTS.slice(0, 6)
    assert.equal(await codeOf(browser, 'PUT', url, { version: 1, slots }), 'E_CHANGED_MEANWHILE')
    assert.deepEqual(await dataOf(browser, 'PUT', url, { version: 2, slots }), { unplaced: 0 })
    assert.deepEqual(await dataOf(browser, 'GET', url), { version: 3, slots })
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
