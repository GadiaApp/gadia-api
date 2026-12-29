import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { createDraft, HOUR, SLOTS } from '#tests/helpers/timetables'

const TRIPLE = { ...HOUR, slotCount: 3, countedMinutes: 180 }

/**
 * The recess comes after the second slot, and lunch after the fourth one: nothing
 * of three slots fits between two of them.
 */
const RECESSES = SLOTS.map((slot) => ({ ...slot, hasRecessAfter: slot.startMinute === 540 }))

test.group('Recesses | school', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  async function setup(client: Parameters<typeof createDraft>[0]) {
    const draft = await createDraft(client)
    const { browser, year } = draft
    await dataOf(browser, 'PUT', `${year}/slots`, { version: 2, slots: RECESSES })
    const read = () => dataOf(browser, 'GET', `${year}/rules`)
    const protect = async (values: object) => {
      const { version } = await read()
      return codeOf(browser, 'PUT', `${year}/rules/recess`, { version, ...values })
    }
    return { ...draft, readRules: read, protect }
  }

  test('are written with the hours, and never at lunch', async ({ client, assert }) => {
    const { browser, year } = await setup(client)
    const { slots } = await dataOf(browser, 'GET', `${year}/slots`)
    assert.deepEqual(
      slots,
      RECESSES.map((slot) => ({ ...slot, canStartInside: false }))
    )
    const both = [{ ...SLOTS[0], hasBreakAfter: true, hasRecessAfter: true }]
    const refusal = await codeOf(browser, 'PUT', `${year}/slots`, { version: 3, slots: both })
    assert.equal(refusal, 'E_INVALID_SLOTS')
  })

  test('are protected only once the school asks for it', async ({ client, assert }) => {
    const { readRules, protect, split, list, browser } = await setup(client)
    const { protectsRecess } = await readRules()
    assert.isFalse(protectsRecess)
    await split([{ ...HOUR, slotCount: 2 }])
    const [{ id }] = await list()
    const crossing = async () => {
      const places = await dataOf(browser, 'GET', `/api/lessons/${id}/places`)
      return places.find(({ weekday, startMinute }: any) => weekday === 1 && startMinute === 540)
    }
    const before = await crossing()
    assert.equal(before.state, 'free')
    assert.isNull(await protect({ protectsRecess: true, exemptsLongLessons: false }))
    const after = await crossing()
    assert.containsSubset(after.issues, [{ code: 'recess', level: 'required', lessonIds: [id] }])
  })

  test('spare the lessons too long to fit, when asked', async ({ client, assert }) => {
    const { readRules, protect, split, list } = await setup(client)
    await split([TRIPLE, { ...HOUR, slotCount: 2 }])
    const { longLessonCount } = await readRules()
    assert.equal(longLessonCount, 1)
    assert.isNull(await protect({ protectsRecess: true, exemptsLongLessons: true }))
    const lessons = await list()
    assert.sameDeepMembers(
      lessons.map(({ slotCount, canCrossRecess }: any) => [slotCount, canCrossRecess]),
      [
        [3, true],
        [2, false],
      ]
    )
    const { longLessonCount: left } = await readRules()
    assert.equal(left, 0)
  })

  test('can be crossed by one lesson, and by its copies', async ({ client, assert }) => {
    const { split, list, browser, year, id, read } = await setup(client)
    await split([HOUR])
    const [{ id: lessonId, version }] = await list()
    const change = { version, canCrossRecess: true }
    assert.isNull(await codeOf(browser, 'PATCH', `/api/lessons/${lessonId}`, change))
    const copy = await dataOf(browser, 'POST', `${year}/timetables`, { name: 'B', fromId: id })
    const { lessons } = await read(copy.id)
    assert.isTrue(lessons[0].canCrossRecess)
  })
})
