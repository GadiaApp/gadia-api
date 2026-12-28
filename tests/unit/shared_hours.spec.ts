import { test } from '@japa/runner'
import { shareLessons, type Share } from '#services/shared_hours'

function share(hours: number[], shares: (number | null)[], given: Record<string, number> = {}) {
  const lessons = hours.map((minutes, index) => ({ id: `l${index}`, minutes: minutes * 60 }))
  const teachers = shares.map((weekly, index): Share => ({
    teacherId: `t${index}`,
    weeklyMinutes: weekly && weekly * 60,
  }))
  const total = hours.reduce((sum, one) => sum + one, 0) * 60
  const minutes = new Map(Object.entries(given).map(([id, one]) => [id, one * 60]))
  const chosen = shareLessons(lessons, teachers, total, minutes)
  return teachers.map(
    ({ teacherId }) =>
      lessons.reduce(
        (sum, { id, minutes: own }) => sum + (chosen.get(id) === teacherId ? own : 0),
        0
      ) / 60
  )
}

test.group('Shared hours', () => {
  test('give each teacher their own hours', ({ assert }) => {
    assert.deepEqual(share([2, 2, 1, 1], [3, 3]), [3, 3])
    assert.deepEqual(share([1, 1, 1, 1, 1, 1], [4, 2]), [4, 2])
    assert.deepEqual(share([1, 1, 0.5, 0.5], [2.5, 0.5]), [2.5, 0.5])
  })

  test('find an exact share when the longest lessons first would miss it', ({ assert }) => {
    assert.deepEqual(share([3, 3, 2, 2, 2], [6, 6]), [6, 6])
  })

  test('come as close as they can', ({ assert }) => {
    const [first, second] = share([2, 2, 2], [3, 3])
    assert.sameMembers([first, second], [4, 2])
  })

  test('split what is left between those without hours', ({ assert }) => {
    assert.deepEqual(share([2, 1, 1, 1, 1], [2, null, null]), [2, 2, 2])
  })

  test('count the lessons that somebody already has', ({ assert }) => {
    assert.deepEqual(share([1, 1], [2, 2], { t0: 2 }), [0, 2])
  })

  test('stay quick for a long list', ({ assert }) => {
    assert.deepEqual(share(Array(60).fill(1), [20, 20, 20]), [20, 20, 20])
  })
})
