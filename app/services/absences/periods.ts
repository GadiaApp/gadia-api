/**
 * What the roll call of a lesson says of a pupil. "there" is for whoever came, even late or
 * exempted, and "unknown" for a lesson that nobody has called.
 */
export type Mark = 'absent' | 'there' | 'unknown'

export interface LessonOfPupil {
  id: string
  startMinute: number
  endMinute: number
  mark: Mark
}

/**
 * One absence, inside one day
 */
export interface AbsencePeriod {
  startMinute: number

  /**
   * End of the last lesson that was missed for sure
   */
  endMinute: number
  missed: string[]

  /**
   * Lessons without a roll call, before the pupil was seen again
   */
  toCheck: string[]

  /**
   * The pupil was seen in a later lesson
   */
  isOver: boolean
}

const byHour = (one: LessonOfPupil, other: LessonOfPupil) =>
  one.startMinute - other.startMinute ||
  one.endMinute - other.endMinute ||
  (one.id < other.id ? -1 : 1)

/**
 * A pupil can be expected in two lessons at once: being seen in one of them is enough
 */
export const isSeenElsewhere = (lesson: LessonOfPupil, lessons: LessonOfPupil[]) =>
  lessons.some(
    ({ mark, startMinute, endMinute }) =>
      mark === 'there' && startMinute < lesson.endMinute && lesson.startMinute < endMinute
  )

/**
 * Groups the lessons that a pupil has missed one after the other, in their own timetable. Only
 * a lesson where they were seen ends an absence: one without a roll call has to be checked.
 *
 * The lessons are those of one day, in any order, without the cancelled ones.
 */
export function periodsOf(lessons: LessonOfPupil[]): AbsencePeriod[] {
  const periods: AbsencePeriod[] = []
  let current: AbsencePeriod | null = null
  for (const lesson of lessons.toSorted(byHour)) {
    const { id, startMinute, endMinute, mark } = lesson
    if (mark === 'there') {
      if (current) current.isOver = true
      current = null
    } else if (isSeenElsewhere(lesson, lessons)) {
      continue
    } else if (mark === 'unknown') {
      current?.toCheck.push(id)
    } else {
      if (!current) {
        current = { startMinute, endMinute, missed: [], toCheck: [], isOver: false }
        periods.push(current)
      }
      current.missed.push(id)
      current.endMinute = Math.max(current.endMinute, endMinute)
    }
  }
  return periods
}
