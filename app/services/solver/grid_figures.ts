import type DayGrid from '#services/day_grid'
import type { Entry, Profile } from '#services/solver/draft_problem'
import { crosses } from '#services/week_board/actor_rules'
import type { Lunch, Placement, WeekBits } from '#services/week_board/types'

export interface GridFigures {
  placedCount: number

  /**
   * Hours without a lesson between two others, for one pupil and for one teacher,
   * in an average week. One hour at lunch time does not count.
   */
  pupilGaps: number
  teacherGaps: number

  /**
   * Days with lessons, for one teacher
   */
  teacherDays: number
}

/**
 * The week of one class or of one teacher, on average
 */
export interface OwnFigures {
  gaps: number
  days: number
}

interface Watched {
  own: Placement[]
  size: number
}

const WEEKS: WeekBits[] = [1, 2]

const round = (value: number) => Math.round(value * 10) / 10

/**
 * Measures a timetable with numbers that a school understands.
 */
export default class GridMeter {
  private readonly placed: { place: Placement; groupIds: string[]; teacherIds: string[] }[]
  private readonly weekdays: number[]
  private readonly grid: DayGrid
  private readonly lunch: Lunch | null
  private readonly stepsPerHour: number

  constructor(
    entries: Entry[],
    private readonly profiles: Profile[],
    places: Map<string, Placement | null>,
    { grid, lunch }: { grid: DayGrid; lunch: Lunch | null }
  ) {
    this.grid = grid
    this.lunch = lunch
    this.stepsPerHour = grid.stepsPerHour
    this.weekdays = [...new Set(grid.slots.map(({ weekday }) => weekday))]
    this.placed = entries.flatMap(({ lesson, groupIds, teacherIds }) => {
      const place = places.get(lesson.id)
      return place ? [{ place, groupIds, teacherIds }] : []
    })
  }

  measureAll(teacherIds: string[]): GridFigures {
    const pupils = this.average(this.profiles.map((profile) => this.watchPupils(profile)))
    const teachers = this.average(teacherIds.map((id) => this.watchTeacher(id)))
    return {
      placedCount: this.placed.length,
      pupilGaps: pupils.gaps,
      teacherGaps: teachers.gaps,
      teacherDays: teachers.days,
    }
  }

  measureTeacher(id: string): OwnFigures {
    return this.average([this.watchTeacher(id)])
  }

  /**
   * The pupils of a class do not all have the same groups
   */
  measureClass(id: string): OwnFigures {
    const own = this.profiles.filter(({ groupIds }) => groupIds.includes(id))
    return this.average(own.map((profile) => this.watchPupils(profile)))
  }

  private watchTeacher(id: string): Watched {
    const own = this.placed.filter(({ teacherIds }) => teacherIds.includes(id))
    return { size: 1, own: own.map(({ place }) => place) }
  }

  private watchPupils({ groupIds, size }: Profile): Watched {
    const own = this.placed.filter((one) => one.groupIds.some((id) => groupIds.includes(id)))
    return { size, own: own.map(({ place }) => place) }
  }

  private average(people: Watched[]): OwnFigures {
    const total = { gaps: 0, days: 0 }
    const count = people.reduce((sum, { size }) => sum + size, 0) * WEEKS.length || 1
    for (const { own, size } of people)
      for (const week of WEEKS) {
        const { gaps, days } = this.measureWeek(own.filter(({ weeks }) => (weeks & week) !== 0))
        total.gaps += gaps * size
        total.days += days * size
      }
    return { gaps: round(total.gaps / count), days: round(total.days / count) }
  }

  private measureWeek(week: Placement[]): OwnFigures {
    const worked = this.weekdays.flatMap((weekday) => {
      const lessons = week.filter((place) => place.weekday === weekday)
      return lessons.length > 0 ? [this.countGaps(weekday, lessons)] : []
    })
    return { gaps: worked.reduce((sum, gaps) => sum + gaps, 0), days: worked.length }
  }

  private countGaps(weekday: number, lessons: Placement[]) {
    const start = Math.min(...lessons.map(({ startMinute }) => startMinute))
    const end = Math.max(...lessons.map(({ endMinute }) => endMinute))
    const free = this.grid.slots.filter(
      (slot) =>
        slot.weekday === weekday &&
        slot.startMinute >= start &&
        slot.endMinute <= end &&
        !lessons.some((place) => crosses(place, slot))
    )
    const { lunch } = this
    const atLunch = lunch === null ? [] : free.filter((slot) => crosses(slot, lunch))
    const { stepsPerHour } = this
    return (free.length - Math.min(atLunch.length, stepsPerHour)) / stepsPerHour
  }
}
