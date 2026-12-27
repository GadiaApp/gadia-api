import { DateTime } from 'luxon'
import { InvalidLinkDates } from '#exceptions/people_exceptions'
import env from '#start/env'

interface Filterable {
  where(column: string, operator: string, value: string): this
  where(callback: (query: any) => void): this
}

/**
 * Returns the current day of the school, such as "2026-09-01". The day of
 * PostgreSQL is never used: its server can be in another time zone.
 */
export function today(zone = env.get('TZ'), now: DateTime = DateTime.now()): string {
  return now.setZone(zone).toISODate()!
}

/**
 * Returns the day and the minute of the school.
 */
export function schoolTime(zone = env.get('TZ'), now: DateTime = DateTime.now()) {
  const local = now.setZone(zone)
  return { day: local.toISODate()!, minute: local.hour * 60 + local.minute }
}

/**
 * What was allowed in the past stays as it was.
 */
export function refusePast(day: string, current: string) {
  if (day < current) throw new InvalidLinkDates()
}

export function dayBefore(day: string): string {
  return DateTime.fromISO(day, { zone: 'utc' }).minus({ days: 1 }).toISODate()!
}

export function yearAfter(day: string): string {
  return DateTime.fromISO(day, { zone: 'utc' }).plus({ years: 1 }).toISODate()!
}

/**
 * The day to show a school year on: today, or its nearest day when it is over
 * or to come.
 */
export function dayWithin({ startsOn, endsOn }: { startsOn: string; endsOn: string }, day: string) {
  if (day < startsOn) return startsOn
  return day > endsOn ? endsOn : day
}

/**
 * Keeps the links that are active on a day, their first and last days included.
 */
export function activeOn<Query extends Filterable>(query: Query, day: string, table?: string) {
  const prefix = table ? `${table}.` : ''
  return query
    .where(`${prefix}starts_on`, '<=', day)
    .where((open) => open.whereNull(`${prefix}ends_on`).orWhere(`${prefix}ends_on`, '>=', day))
}
