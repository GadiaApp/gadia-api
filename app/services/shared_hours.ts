/**
 * A teacher who gives a part of the hours of a course
 */
export interface Share {
  teacherId: string

  /**
   * Null for an equal part of what the others leave
   */
  weeklyMinutes: number | null
}

interface Portion {
  id: string

  /**
   * What the lesson is worth in a week: half as much every other week
   */
  minutes: number
}

/**
 * Beyond this many ways, the best one is not searched for: a good one is enough.
 */
const MOST_WAYS = 60_000

/**
 * What each teacher still has to give, once the hours are known for everybody.
 */
function measureShares(shares: Share[], total: number, given: Map<string, number>) {
  const known = shares.reduce((sum, { weeklyMinutes }) => sum + (weeklyMinutes ?? 0), 0)
  const open = shares.filter(({ weeklyMinutes }) => weeklyMinutes === null).length
  const part = open > 0 ? Math.max(0, total - known) / open : 0
  return shares.map(
    ({ teacherId, weeklyMinutes }) => (weeklyMinutes ?? part) - (given.get(teacherId) ?? 0)
  )
}

/**
 * The longest lessons first, each to whoever still has the most to give.
 */
function shareQuickly(lessons: Portion[], left: number[]) {
  const rest = [...left]
  return lessons.map(({ minutes }) => {
    const teacher = rest.indexOf(Math.max(...rest))
    rest[teacher] -= minutes
    return teacher
  })
}

const gapOf = (rest: number[]) => rest.reduce((sum, minutes) => sum + Math.abs(minutes), 0)

function shareExactly(lessons: Portion[], left: number[], start: number[]) {
  const rest = [...left]
  const current: number[] = []
  let best = start
  let lowest = gapOf(
    left.map((minutes, teacher) =>
      lessons.reduce(
        (sum, one, index) => (start[index] === teacher ? sum - one.minutes : sum),
        minutes
      )
    )
  )
  const place = (index: number) => {
    if (lowest === 0) return
    if (index === lessons.length) {
      const gap = gapOf(rest)
      if (gap < lowest) [lowest, best] = [gap, [...current]]
      return
    }
    for (const teacher of rest.keys()) {
      rest[teacher] -= lessons[index].minutes
      current.push(teacher)
      place(index + 1)
      current.pop()
      rest[teacher] += lessons[index].minutes
    }
  }
  place(0)
  return best
}

/**
 * Gives one teacher to each lesson, as close as possible to the hours of everybody.
 * "total" is the whole course, and "given" what each one already has. Somebody can
 * change it afterwards.
 */
export function shareLessons(
  lessons: Portion[],
  shares: Share[],
  total: number,
  given = new Map<string, number>()
): Map<string, string> {
  if (shares.length === 0) return new Map()
  const sorted = lessons.toSorted((a, b) => b.minutes - a.minutes)
  const left = measureShares(shares, total, given)
  const quick = shareQuickly(sorted, left)
  const isSmall = shares.length ** sorted.length <= MOST_WAYS
  const chosen = isSmall ? shareExactly(sorted, left, quick) : quick
  return new Map(sorted.map(({ id }, index) => [id, shares[chosen[index]].teacherId]))
}
