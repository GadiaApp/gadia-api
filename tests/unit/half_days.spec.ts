import { test } from '@japa/runner'
import { halfDaysOf, reachedThreshold, type LessonForHalfDay } from '#services/attendance/half_days'

const NOON = 780
const HOURS = [480, 540, 600, 660, 840, 900]

/**
 * One letter for each lesson, the last two in the afternoon: a for absent, e for excused, p for
 * there, ? for not called and - for nothing
 */
const dayOf = (letters: string): LessonForHalfDay[] =>
  [...letters].flatMap((letter, index) => {
    const mark = ({ 'a': 'absent', 'e': 'absent', 'p': 'there', '?': 'unknown' } as const)[letter]
    const startMinute = HOURS[index]
    const isExcused = letter === 'e'
    return mark
      ? [{ id: String(index), startMinute, endMinute: startMinute + 55, mark, isExcused }]
      : []
  })

const describe = (letters: string) =>
  halfDaysOf(dayOf(letters), NOON).map(({ part, missed, unexcused, isToCheck }) =>
    [part, missed, unexcused ?? 'excused', ...(isToCheck ? ['check'] : [])].join(' ')
  )

test.group('Half-days', () => {
  test('are missed in whole when the pupil came to no lesson', ({ assert }) => {
    assert.deepEqual(describe('aaaapp'), ['morning whole whole'])
    assert.deepEqual(describe('aaaaaa'), ['morning whole whole', 'afternoon whole whole'])
    assert.deepEqual(describe('---a--'), ['morning whole whole'])
    assert.deepEqual(describe('pppppp'), [])
    assert.deepEqual(describe(''), [])
  })

  test('are missed in part when the pupil came to a lesson', ({ assert }) => {
    assert.deepEqual(describe('paaapa'), ['morning part part', 'afternoon part part'])
  })

  test('are never whole while a lesson was not called', ({ assert }) => {
    assert.deepEqual(describe('a?aa--'), ['morning part part check'])
    assert.deepEqual(describe('a?p---'), ['morning part part'])
    assert.deepEqual(describe('????--'), [])
  })

  test('only count for what has no excuse', ({ assert }) => {
    assert.deepEqual(describe('eeee--'), ['morning whole excused'])
    assert.deepEqual(describe('eeaa--'), ['morning whole part'])
    assert.deepEqual(describe('a?ee--'), ['morning part part check'])
  })

  test('leave out a lesson when the pupil was seen elsewhere', ({ assert }) => {
    const [first, second] = dayOf('aa')
    const elsewhere = { ...first, id: 'other', mark: 'there' as const }
    assert.deepEqual(halfDaysOf([first, elsewhere], NOON), [])
    const [half] = halfDaysOf([first, elsewhere, second], NOON)
    assert.equal(half.missed, 'part')
  })

  test('put a lesson where it begins', ({ assert }) => {
    const long = { ...dayOf('a')[0], startMinute: 750, endMinute: 850 }
    assert.equal(halfDaysOf([long], NOON)[0].part, 'morning')
    assert.equal(halfDaysOf([{ ...long, startMinute: NOON }], NOON)[0].part, 'afternoon')
  })
})

test.group('Half-days | thresholds', () => {
  const rules = { halfDayCut: NOON, firstThreshold: 4, secondThreshold: 10 }
  const strict = { ...rules, countsPartHalfDays: false }

  test('are reached by the whole half-days, and by the others when the school says so', ({
    assert,
  }) => {
    assert.equal(reachedThreshold({ whole: 3, part: 9 }, strict), 0)
    assert.equal(reachedThreshold({ whole: 4, part: 0 }, strict), 1)
    assert.equal(reachedThreshold({ whole: 10, part: 0 }, strict), 2)
    const wide = { ...rules, countsPartHalfDays: true }
    assert.equal(reachedThreshold({ whole: 3, part: 1 }, wide), 1)
    assert.equal(reachedThreshold({ whole: 3, part: 7 }, wide), 2)
  })
})
