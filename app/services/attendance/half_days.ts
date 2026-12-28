import { isSeenElsewhere, type LessonOfPupil } from '#services/absences/periods'

export type HalfDayPart = 'morning' | 'afternoon'
export type Extent = 'whole' | 'part'

export interface LessonForHalfDay extends LessonOfPupil {
  /**
   * The school has accepted the absence, with a reason that does not count
   */
  isExcused: boolean
}

export interface HalfDay {
  part: HalfDayPart
  missed: Extent

  /**
   * What is left without a valid reason
   */
  unexcused: Extent | null

  /**
   * It would be a whole one, but for lessons that nobody has called
   */
  isToCheck: boolean
}

export interface HalfDayRules {
  /**
   * Minute that separates the morning from the afternoon
   */
  halfDayCut: number
  firstThreshold: number
  secondThreshold: number
  countsPartHalfDays: boolean
}

function describe(part: HalfDayPart, lessons: LessonForHalfDay[]): HalfDay | null {
  const missed = lessons.filter(({ mark }) => mark === 'absent')
  if (missed.length === 0) return null
  const unexcused = missed.filter(({ isExcused }) => !isExcused)
  const extentOf = ({ length }: unknown[]) => (length === lessons.length ? 'whole' : 'part')
  return {
    part,
    missed: extentOf(missed),
    unexcused: unexcused.length > 0 ? extentOf(unexcused) : null,
    isToCheck: missed.length < lessons.length && lessons.every(({ mark }) => mark !== 'there'),
  }
}

/**
 * Lists the half-days that a pupil has missed in a day, in whole or in part. A lesson that
 * nobody has called proves nothing, so that its half-day is never a whole one.
 *
 * The lessons are those where the pupil had to be, without the cancelled ones.
 */
export function halfDaysOf(lessons: LessonForHalfDay[], cut: number): HalfDay[] {
  const isSeen = (lesson: LessonForHalfDay) => isSeenElsewhere(lesson, lessons)
  const expected = lessons.map((lesson) =>
    lesson.mark !== 'there' && isSeen(lesson) ? { ...lesson, mark: 'there' as const } : lesson
  )
  const halves = [
    describe(
      'morning',
      expected.filter(({ startMinute }) => startMinute < cut)
    ),
    describe(
      'afternoon',
      expected.filter(({ startMinute }) => startMinute >= cut)
    ),
  ]
  return halves.filter((half) => half !== null)
}

/**
 * Tells which threshold of the school a month has reached: 0 for none
 */
export function reachedThreshold(
  { whole, part }: Record<Extent, number>,
  { firstThreshold, secondThreshold, countsPartHalfDays }: HalfDayRules
): 0 | 1 | 2 {
  const total = countsPartHalfDays ? whole + part : whole
  if (total >= secondThreshold) return 2
  return total >= firstThreshold ? 1 : 0
}
