import type { LessonWeeks } from '#models/lesson'
import type { Slot } from '#services/day_grid'
import { alternate, listWeeks } from '#services/year_weeks'

interface Period {
  startsOn: string
  endsOn: string
}

interface Course {
  id: string
  isShared: boolean
}

interface Lesson {
  slotCount: number
  weeks: LessonWeeks
}

type IdOf = (kind: string, key: string) => string

const LESSON_MINUTES = 55
const COUNTED_MINUTES = 60
const MORNING = [480, 540, 610, 670]
const AFTERNOON = [810, 870, 940, 1000]
const LAST_OF_MORNING = 670
const WEDNESDAY = 3

const once = (slotCount: number, weeks: LessonWeeks = 'all'): Lesson => ({ slotCount, weeks })

/**
 * Three hours each: one long lesson and a short one, or two hours and a third
 * one shared between the weeks A and B.
 */
const PATTERNS = {
  alone: [once(2), once(1)],
  shared: [once(1), once(1), once(1, 'a'), once(1, 'b')],
}

function listSlots(): Slot[] {
  return [1, 2, 3, 4, 5].flatMap((weekday) =>
    [...MORNING, ...(weekday === WEDNESDAY ? [] : AFTERNOON)].map((startMinute) => ({
      weekday,
      startMinute,
      endMinute: startMinute + LESSON_MINUTES,
      countedMinutes: COUNTED_MINUTES,
      hasBreakAfter: startMinute === LAST_OF_MORNING,
    }))
  )
}

/**
 * Describes the hours of the fictional school, its weeks A and B, and a draft
 * whose lessons are not placed yet.
 */
export function buildDemoTimetable(
  year: Period & { id: string },
  closures: Period[],
  courses: Course[],
  idOf: IdOf
) {
  const { id: schoolYearId, startsOn, endsOn } = year
  const slots = listSlots()
  const weekdays = slots.map(({ weekday }) => weekday)
  const weeks = alternate(listWeeks(year, closures, weekdays))
  const timetableId = idOf('timetable', startsOn)
  return {
    slots: slots.map((slot) => ({
      id: idOf('slot', `${startsOn}:${slot.weekday}:${slot.startMinute}`),
      schoolYearId,
      ...slot,
    })),
    weekKinds: weeks.flatMap(({ monday, kind }) =>
      kind ? [{ id: idOf('week', monday), schoolYearId, monday, kind }] : []
    ),
    timetables: [{ id: timetableId, schoolYearId, name: 'Brouillon de rentrée', startsOn, endsOn }],
    lessons: courses.flatMap(({ id: courseId, isShared }) =>
      PATTERNS[isShared ? 'shared' : 'alone'].map(({ slotCount, weeks: lessonWeeks }, index) => ({
        id: idOf('lesson', `${courseId}:${index}`),
        timetableId,
        schoolYearId,
        courseId,
        slotCount,
        countedMinutes: slotCount * COUNTED_MINUTES,
        weeks: lessonWeeks,
      }))
    ),
  }
}

export type DemoTimetable = ReturnType<typeof buildDemoTimetable>
