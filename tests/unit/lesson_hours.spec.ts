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
    assert.deepEqual(timesOf(cutHours([hour(480)], 2)), [
      [480, 510],
      [510, 535],
    ])
    assert.deepEqual(timesOf(cutHours([hour(480)], 4)), [
      [480, 495],
      [495, 510],
      [510, 525],
      [525, 535],
    ])
  })

  test('that are too short for it are cut evenly', ({ assert }) => {
    const [first, ...others] = cutHours([hour(480, 45)], 4)
    assert.deepEqual(timesOf([first, ...others]), [
      [480, 492],
      [492, 503],
      [503, 514],
      [514, 525],
    ])
    assert.throws(() => cutHours([hour(480, 3)], 4))
  })

  test('come back as they were, whatever the steps', ({ assert }) => {
    const hours = [
      hour(480, 55, { hasRecessAfter: true, countedMinutes: 55 }),
      hour(550, 55, { hasBreakAfter: true, canStartInside: true }),
      hour(780, 50),
    ]
    for (const steps of STEPS_PER_HOUR) {
      const cut = cutHours(hours, steps)
      const expected = hours.map((one) => ({
        ...one,
        canStartInside: one.canStartInside && steps > 1,
      }))
      assert.deepEqual(joinSteps(cut), expected, `${steps}`)
      assert.equal(new DayGrid(cut).stepsPerHour, steps)
    }
  })

  test('hold a lesson of an hour and a half', ({ assert }) => {
    const grid = new DayGrid(cutHours([hour(480), hour(540, 55, { canStartInside: true })], 2))
    assert.equal(grid.endOf(1, 480, 3), 570)
    assert.isFalse(grid.hasForbiddenStart({ weekday: 1, startMinute: 480 }))
    assert.isTrue(grid.hasForbiddenStart({ weekday: 1, startMinute: 510 }))
    assert.isFalse(grid.hasForbiddenStart({ weekday: 1, startMinute: 570 }))
  })
})
