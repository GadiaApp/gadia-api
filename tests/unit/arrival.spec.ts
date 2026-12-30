import { test } from '@japa/runner'
import { noteOnArrival } from '#services/absences/arrival'

const lesson = (startMinute: number, mark: 'absent' | 'unknown' | 'there' = 'absent') => ({
  startMinute,
  endMinute: startMinute + 55,
  mark,
})

test.group('Arrival of a pupil', () => {
  test('makes a delay of the lesson that is going on', ({ assert }) => {
    const late = { state: 'late', lateMinutes: 12, exit: null }
    assert.deepEqual(noteOnArrival(lesson(480), 492), late)
    assert.deepEqual(noteOnArrival(lesson(480, 'unknown'), 492), late)
  })

  test('leaves the lessons that are over before it', ({ assert }) => {
    assert.isNull(noteOnArrival(lesson(480), 535))
    assert.isNull(noteOnArrival(lesson(480), 600))
  })

  test('only makes present somebody who was noted absent', ({ assert }) => {
    assert.equal(noteOnArrival(lesson(540), 540)!.state, 'present')
    assert.isNull(noteOnArrival(lesson(540, 'unknown'), 500))
    assert.isNull(noteOnArrival(lesson(480, 'there'), 492))
  })
})
