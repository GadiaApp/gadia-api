import { DateTime } from 'luxon'
import { AbsenceTooLong } from '#exceptions/day_exceptions'

/**
 * From a minute of a day to a minute of another one, in the time of the school
 */
export interface Period {
  startsOn: string
  startMinute: number
  endsOn: string
  endMinute: number
}

export interface Moment {
  heldOn: string
  startMinute: number
  endMinute: number
}

const MOST_DAYS = 400

/**
 * The longest outing: it is written on every lesson
 */
export const LONGEST_OUTING = 62

const isBefore = (day: string, minute: number, otherDay: string, otherMinute: number) =>
  day < otherDay || (day === otherDay && minute < otherMinute)

/**
 * Tells whether a lesson takes place, even in part, during an absence.
 */
export const covers = (period: Period, { heldOn, startMinute, endMinute }: Moment) =>
  isBefore(heldOn, startMinute, period.endsOn, period.endMinute) &&
  isBefore(period.startsOn, period.startMinute, heldOn, endMinute)

export const crosses = (one: Period, other: Period) =>
  isBefore(one.startsOn, one.startMinute, other.endsOn, other.endMinute) &&
  isBefore(other.startsOn, other.startMinute, one.endsOn, one.endMinute)

export function checkPeriod(
  { startsOn, startMinute, endsOn, endMinute }: Period,
  mostDays = MOST_DAYS
) {
  const length = DateTime.fromISO(endsOn).diff(DateTime.fromISO(startsOn), 'days').days
  if (!isBefore(startsOn, startMinute, endsOn, endMinute) || length > mostDays)
    throw new AbsenceTooLong()
}
