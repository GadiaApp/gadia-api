import { test } from '@japa/runner'
import DayGrid, { type Slot } from '#services/day_grid'
import { cutHours, joinSteps, type LessonHour, STEPS_PER_HOUR } from '#services/lesson_hours'

const hour = (startMinute: number, length = 55, more: Partial<LessonHour> = {}): LessonHour => ({
  weekday: 1,
  startMinute,
  endMinute: startMinute + length,
  countedMinutes: 60,
  hasBreakAfter: false,
  hasRecessAfter: false,
  canStartInside: false,
  ...more,
})

const timesOf = (steps: Slot[]) =>
  steps.map(({ startMinute, endMinute }) => [startMinute, endMinute])

test.group('Hours of lesson', () => {
  test('are cut in what each step counts for, and the last one takes the rest', ({ assert }) => {
    assert.deepEqual(timesOf(cutHours([hour(480)], 2, 'uneven')), [
      [480, 510],
      [510, 535],
    ])
    assert.deepEqual(timesOf(cutHours([hour(480)], 4, 'uneven')), [
      [480, 495],
      [495, 510],
      [510, 525],
      [525, 535],
    ])
  })

  test('that are too short for it share what is left', ({ assert }) => {
    const [first, ...others] = cutHours([hour(480, 45)], 4, 'uneven')
    assert.deepEqual(timesOf([first, ...others]), [
      [480, 495],
      [495, 510],
      [510, 518],
      [518, 525],
    ])
    assert.throws(() => cutHours([hour(480, 3)], 4, 'uneven'))
  })

  test('cut in quarters are also cut where the halves were', ({ assert }) => {
    for (const [length, countedMinutes] of [
      [50, 50],
      [55, 55],
      [45, 60],
      [90, 90],
      [55, 60],
    ]) {
      const one = hour(480, length, { countedMinutes })
      const [half] = cutHours([one], 2, 'uneven')
      const quarters = cutHours([one], 4, 'uneven').map(({ endMinute }) => endMinute)
      assert.equal(quarters[1], half.endMinute, `${length} minutes`)
    }
  })

  test('come back as they were, whatever the steps', ({ assert }) => {
    const hours = [
      hour(480, 55, { hasRecessAfter: true, countedMinutes: 55 }),
      hour(550, 55, { hasBreakAfter: true, canStartInside: true }),
      hour(780, 50),
    ]
    for (const steps of STEPS_PER_HOUR) {
      const cut = cutHours(hours, steps, 'uneven')
      const expected = hours.map((one) => ({
        ...one,
        canStartInside: one.canStartInside && steps > 1,
      }))
      assert.deepEqual(joinSteps(cut), expected, `${steps}`)
      assert.equal(new DayGrid(cut).stepsPerHour, steps)
    }
  })

  test('hold a lesson of an hour and a half', ({ assert }) => {
    const grid = new DayGrid(cutHours([hour(480), hour(540)], 2, 'uneven'))
    assert.equal(grid.endOf(1, 480, 3), 570)
  })

  test('let lessons start inside as the school says', ({ assert }) => {
    const hours = [hour(480), hour(540, 55, { canStartInside: true })]
    const [ONE_HOUR, HOUR_AND_HALF] = [2, 3]
    for (const [rule, ofOneHour, ofHourAndHalf] of [
      ['never', [480, 540, 570], [480, 540, 570]],
      ['uneven', [480, 540, 570], [480, 510, 540, 570]],
      ['always', [480, 510, 540, 570], [480, 510, 540, 570]],
    ] as const) {
      const grid = new DayGrid(cutHours(hours, 2, rule))
      const startsOf = (slotCount: number) =>
        grid.slots
          .filter((slot) => !grid.hasForbiddenStart(slot, slotCount))
          .map(({ startMinute }) => startMinute)
      assert.deepEqual(startsOf(ONE_HOUR), [...ofOneHour], `${rule}, an hour`)
      assert.deepEqual(startsOf(HOUR_AND_HALF), [...ofHourAndHalf], `${rule}, an hour and a half`)
    }
  })
})
