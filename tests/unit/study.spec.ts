import { test } from '@japa/runner'
import type { LeavePermission, Regime } from '#contracts/leave'
import { answerAtGate, isExpectedInStudy, type PupilDay } from '#services/study/stay'

const CUT = 13 * 60
const hour = (start: number, end = start + 1) => ({ startMinute: start * 60, endMinute: end * 60 })
const rule = (regime: Regime | null, permission: LeavePermission | null) => ({ regime, permission })

/**
 * Lessons at 8, 10, 11, 14 and 16 h; the one of 11 h is cancelled
 */
const DAY: PupilDay = {
  usual: [hour(8), hour(10), hour(11), hour(14), hour(16)],
  actual: [hour(8), hour(10), hour(14), hour(16)],
}
const HOURS = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]

const answers = (regime: Regime | null, permission: LeavePermission | null, day = DAY) =>
  HOURS.map((one) => answerAtGate(rule(regime, permission), day, one * 60 + 20, CUT)[0]).join('')

test.group('Gate', () => {
  test('keeps who has no permission until the last lesson of the day', ({ assert }) => {
    assert.equal(answers('half_board', 'never'), 'lsssssssssl')
    assert.equal(answers('half_board', null), 'lsssssssssl')
  })

  test('lets who eats at home go out over lunch', ({ assert }) => {
    assert.equal(answers('external', 'never'), 'lssssllsssl')
  })

  test('opens the usual gaps, and those of the cancelled lessons', ({ assert }) => {
    assert.equal(answers('half_board', 'usual'), 'lslssllslsl')
    assert.equal(answers('half_board', 'actual'), 'lslslllslsl')
  })

  test('asks about a boarder, or who can be one, outside of the lessons of the day', ({
    assert,
  }) => {
    assert.equal(answers('boarder', 'actual'), 'aslsl' + 'llslsa')
    assert.equal(answers(null, null), 'asssss' + 'ssssa')
    assert.equal(answers('boarder', 'never', { usual: [], actual: [] }), 'a'.repeat(11))
    assert.equal(answers('external', null, { usual: [], actual: [] }), 'l'.repeat(11))
  })

  test('does not open for a break between two lessons', ({ assert }) => {
    const lessons = [
      { startMinute: 480, endMinute: 535 },
      { startMinute: 550, endMinute: 605 },
    ]
    const day = { usual: lessons, actual: lessons }
    assert.equal(answerAtGate(rule('external', 'actual'), day, 540, CUT), 'stay')
    assert.equal(answerAtGate(rule('external', 'actual'), day, 605, CUT), 'leave')
  })

  test('keeps a pupil in a lesson that was moved to a usual gap', ({ assert }) => {
    const day = { usual: [hour(8)], actual: [hour(8), hour(15)] }
    assert.equal(answerAtGate(rule('external', 'usual'), day, 15 * 60, CUT), 'stay')
    assert.equal(answerAtGate(rule('external', 'usual'), day, 10 * 60, CUT), 'leave')
  })
})

test.group('Study periods', () => {
  const lunch = hour(12, 14)
  const expected = (regime: Regime | null, permission: LeavePermission | null, day = DAY) =>
    HOURS.filter((one) =>
      isExpectedInStudy(rule(regime, permission), day, hour(one), { halfDayCut: CUT, lunch })
    )

  test('wait for who has to stay without a lesson', ({ assert }) => {
    assert.deepEqual(expected(null, null), [9, 11, 15])
    assert.deepEqual(expected('external', 'never'), [9, 11, 15])
    assert.deepEqual(expected('half_board', 'usual'), [11])
    assert.deepEqual(expected('half_board', 'actual'), [])
  })

  test('wait over lunch only for who has lost a lesson', ({ assert }) => {
    const day = { usual: [hour(8), hour(12), hour(15)], actual: [hour(8), hour(15)] }
    assert.deepEqual(expected('half_board', 'never', day), [9, 10, 11, 12, 14])
  })
})
