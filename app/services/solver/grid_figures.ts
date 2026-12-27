import type DayGrid from '#services/day_grid'
import type { Entry, Profile } from '#services/solver/draft_problem'
import { crosses } from '#services/week_board/actor_rules'
import type { Lunch, Placement, WeekBits } from '#services/week_board/types'

export interface GridFigures {
  placedCount: number

  /**
   * Slots without a lesson between two others, for one pupil and for one teacher,
   * in an average week. One slot at lunch time does not count.
   */
  pupilGaps: number
  teacherGaps: number

  /**
   * Days with lessons, for one teacher
   */
  teacherDays: number
}

const WEEKS: WeekBits[] = [1, 2]

const round = (value: number) => Math.round(value * 10) / 10

/**
 * Measures a timetable with numbers that a school understands.
 */
export function measureGrid(
  entries: Entry[],
  profiles: Profile[],
  places: Map<string, Placement | null>,
  { grid, lunch }: { grid: DayGrid; lunch: Lunch | null }
): GridFigures {
  const placed = entries.flatMap(({ lesson, groupIds, teacherIds }) => {
    const place = places.get(lesson.id)
    return place ? [{ place, groupIds, teacherIds }] : []
  })
  const weekdays = [...new Set(grid.slots.map(({ weekday }) => weekday))]

  const measureWeek = (week: Placement[]) => {
    const days = weekdays.map((weekday) => {
      const lessons = week.filter((place) => place.weekday === weekday)
      if (lessons.length === 0) return null
      const start = Math.min(...lessons.map(({ startMinute }) => startMinute))
      const end = Math.max(...lessons.map(({ endMinute }) => endMinute))
      const free = grid.slots.filter(
        (slot) =>
          slot.weekday === weekday &&
          slot.startMinute >= start &&
          slot.endMinute <= end &&
          !lessons.some((place) => crosses(place, slot))
      )
      const isLunchFree = lunch !== null && free.some((slot) => crosses(slot, lunch))
      return free.length - Number(isLunchFree)
    })
    const worked = days.filter((gaps) => gaps !== null)
    return { gaps: worked.reduce((sum, gaps) => sum + gaps, 0), days: worked.length }
  }

  const measurePeople = (people: { own: Placement[]; size: number }[]) => {
    const total = { gaps: 0, days: 0 }
    const count = people.reduce((sum, { size }) => sum + size, 0) * WEEKS.length || 1
    for (const { own, size } of people)
      for (const week of WEEKS) {
        const { gaps, days } = measureWeek(own.filter(({ weeks }) => (weeks & week) !== 0))
        total.gaps += gaps * size
        total.days += days * size
      }
    return { gaps: round(total.gaps / count), days: round(total.days / count) }
  }

  const pupils = measurePeople(
    profiles.map(({ groupIds, size }) => ({
      size,
      own: placed
        .filter((one) => one.groupIds.some((id) => groupIds.includes(id)))
        .map(({ place }) => place),
    }))
  )
  const teacherIds = [...new Set(entries.flatMap((entry) => entry.teacherIds))]
  const teachers = measurePeople(
    teacherIds.map((id) => ({
      size: 1,
      own: placed.filter((one) => one.teacherIds.includes(id)).map(({ place }) => place),
    }))
  )
  return {
    placedCount: placed.length,
    pupilGaps: pupils.gaps,
    teacherGaps: teachers.gaps,
    teacherDays: teachers.days,
  }
}
