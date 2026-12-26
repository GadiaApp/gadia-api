import { DateTime } from 'luxon'
import type { WeekLetter } from '#models/week_kind'

interface Period {
  startsOn: string
  endsOn: string
}

export interface Week {
  /**
   * First day of the week, which can come before the year
   */
  monday: string
  kind: WeekLetter | null

  /**
   * False when the school is closed the whole week
   */
  isOpen: boolean
}

const DAYS_WITHOUT_SLOTS = [1, 2, 3, 4, 5]

const readDay = (day: string) => DateTime.fromISO(day, { zone: 'utc' })

/**
 * Lists the weeks of a year. The days of lessons are those that have slots, or
 * from Monday to Friday before the school has chosen its hours.
 */
export function listWeeks(
  year: Period,
  closures: Period[],
  weekdays: Iterable<number>,
  kinds: Map<string, WeekLetter> = new Map()
): Week[] {
  const chosen = new Set(weekdays)
  const working = [...(chosen.size > 0 ? chosen : DAYS_WITHOUT_SLOTS)]
  const isOpenDay = (day: string) =>
    day >= year.startsOn &&
    day <= year.endsOn &&
    !closures.some(({ startsOn, endsOn }) => startsOn <= day && day <= endsOn)

  const weeks: Week[] = []
  const last = readDay(year.endsOn)
  for (
    let start = readDay(year.startsOn).startOf('week');
    start <= last;
    start = start.plus({ weeks: 1 })
  ) {
    const monday = start.toISODate()!
    const isOpen = working.some((weekday) =>
      isOpenDay(start.plus({ days: weekday - 1 }).toISODate()!)
    )
    weeks.push({ monday, kind: kinds.get(monday) ?? null, isOpen })
  }
  return weeks
}

/**
 * Alternates A and B on the weeks that have lessons: the letter goes on after
 * the holidays where it had stopped.
 */
export function alternate(weeks: Week[]): Week[] {
  let count = 0
  return weeks.map((week) => {
    const kind = count % 2 === 0 ? 'a' : 'b'
    if (week.isOpen) count++
    return { ...week, kind: week.isOpen ? kind : null }
  })
}
