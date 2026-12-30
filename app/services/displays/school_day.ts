import { DateTime } from 'luxon'
import ClosedPeriod from '#models/closed_period'
import DaySlot from '#models/day_slot'
import SchoolYear from '#models/school_year'
import WeekKind from '#models/week_kind'
import { schoolTime } from '#services/calendar'
import { joinSteps } from '#services/lesson_hours'
import { readRealLessons, readWaitingLessons, type RealLesson } from '#services/schedules'

const MEAL_MINUTES = 45
const BREAK_MINUTES = 10
const LONGEST_SEARCH = 120

export interface Hours {
  startMinute: number
  endMinute: number
}

interface Closure {
  name: string
  startsOn: string
  endsOn: string
}

interface Opening {
  day: string
  minute: number
}

/**
 * What happens in the school between the lessons. "next" tells when they start
 * again.
 */
export interface Moment {
  kind: 'break' | 'meal' | 'over' | 'holidays'
  name: string | null
  next: Opening | null
}

const readDay = (day: string) => DateTime.fromISO(day, { zone: 'utc' })
const covers = (day: string) => (one: { startsOn: string; endsOn: string }) =>
  one.startsOn <= day && day <= one.endsOn

/**
 * The current day of the school, read once for all the panels of a display.
 */
export default class SchoolDay {
  private constructor(
    readonly day: string,
    readonly minute: number,
    private years: SchoolYear[],
    private week: DaySlot[],
    readonly closures: ClosedPeriod[],
    readonly weekKind: 'a' | 'b' | null
  ) {}

  /**
   * The closed days that the families do not see yet are left out, unless they have begun:
   * a closed school is not news, and a display must not announce lessons for tomorrow.
   */
  static async read() {
    const { day, minute } = schoolTime()
    const years = await SchoolYear.query().where('endsOn', '>=', day).orderBy('startsOn')
    const year = years.find(covers(day))
    const week = await DaySlot.query()
      .whereIn(
        'schoolYearId',
        years.map(({ id }) => id)
      )
      .orderBy('weekday')
      .orderBy('startMinute')
    const closures = await ClosedPeriod.query()
      .where('endsOn', '>=', day)
      .where((shown) =>
        shown
          .whereNull('shownAt')
          .orWhere('shownAt', '<=', DateTime.now().toJSDate())
          .orWhere('startsOn', '<=', day)
      )
      .orderBy('startsOn')
      .orderBy('name')
    const monday = readDay(day).startOf('week').toISODate()!
    const letter = year
      ? await WeekKind.query().where({ schoolYearId: year.id, monday }).first()
      : null
    return new SchoolDay(day, minute, years, week, closures, letter?.kind ?? null)
  }

  /**
   * The hours of the lessons of today, none when the school is closed
   */
  get hours(): Hours[] {
    return this.hoursOn(this.day)
  }

  /**
   * The current hour and those that come after it
   */
  hoursFromNow(count: number) {
    return this.hours.filter(({ endMinute }) => endMinute > this.minute).slice(0, count)
  }

  readLessons(roomIds?: string[]): Promise<RealLesson[]> {
    return readRealLessons(this.day, roomIds)
  }

  /**
   * Those that wait for one of these rooms, or another one like them
   */
  readWaiting(roomIds: string[]): Promise<RealLesson[]> {
    return readWaitingLessons(this.day, roomIds)
  }

  /**
   * Holidays, a closed day, or a day out of the school years. A school that has not written
   * its hours yet is never on holiday.
   */
  get isHoliday() {
    if (this.week.length === 0) return false
    return this.closureOf(this.day) !== undefined || !this.years.some(covers(this.day))
  }

  /**
   * The week has no hours for today, or it is a holiday. The lessons do not count: the school
   * is open on a day when none is placed, or when all of them are cancelled.
   */
  get isClosed() {
    return this.week.length > 0 && this.hours.length === 0
  }

  /**
   * Null during the lessons, and before the first one.
   */
  get moment(): Moment | null {
    if (this.week.length === 0) return null
    if (this.isHoliday) {
      const name = this.closureOf(this.day)?.name ?? null
      return { kind: 'holidays', name, next: this.nextOpening() }
    }

    const last = this.hours.at(-1)
    if (!last || last.endMinute <= this.minute)
      return { kind: 'over', name: null, next: this.nextOpening() }

    const next = this.hours.find(({ startMinute }) => startMinute > this.minute)
    const former = this.hours.findLast(({ endMinute }) => endMinute <= this.minute)
    const isLesson = this.hours.some(
      ({ startMinute, endMinute }) => startMinute <= this.minute && this.minute < endMinute
    )
    if (!next || !former || isLesson) return null
    const length = next.startMinute - former.endMinute
    if (length < BREAK_MINUTES) return null
    return {
      kind: length >= MEAL_MINUTES ? 'meal' : 'break',
      name: null,
      next: { day: this.day, minute: next.startMinute },
    }
  }

  private closureOf(day: string): Closure | undefined {
    const found = this.closures.filter(covers(day))
    return found.find(({ kind }) => kind === 'holidays') ?? found[0]
  }

  private hoursOn(day: string): Hours[] {
    const year = this.years.find(covers(day))
    if (!year || this.closureOf(day)) return []
    const { weekday } = readDay(day)
    const steps = this.week.filter(
      (slot) => slot.schoolYearId === year.id && slot.weekday === weekday
    )
    return joinSteps(steps).map(({ startMinute, endMinute }) => ({ startMinute, endMinute }))
  }

  /**
   * The first lesson after a day
   */
  nextOpening(after = this.day): Opening | null {
    for (let count = 1; count <= LONGEST_SEARCH; count++) {
      const day = readDay(after).plus({ days: count }).toISODate()!
      const [first] = this.hoursOn(day)
      if (first) return { day, minute: first.startMinute }
    }
    return null
  }
}
