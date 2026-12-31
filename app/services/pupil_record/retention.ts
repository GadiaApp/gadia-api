import type { DateTime } from 'luxon'
import type { MeasureType } from '#contracts/pupil_record'
import env from '#start/env'

/**
 * School years that a measure stays after the one when it was given, as the code of education says
 * for the sanctions. The others go with the year.
 */
const YEARS: Partial<Record<MeasureType, number>> = {
  reprimand: 1,
  community_service: 1,
  class_exclusion: 2,
  school_exclusion: 2,
}

const INCIDENT_YEARS = 1
const LAST_DAY = '08-31'

/**
 * Last day of the school year of a day, some years later. It lasts until the end of August: what
 * is given in the last days of lessons can still be read during the summer.
 */
export function endOfYear(day: string, later = 0) {
  const year = Number(day.slice(0, 4))
  const isAfterSummer = day.slice(5) > LAST_DAY
  return `${year + (isAfterSummer ? 1 : 0) + later}-${LAST_DAY}`
}

/**
 * Nothing goes away before the family could read it
 */
const readingDay = (day: string, shownFrom: DateTime | null) => {
  const shownOn = shownFrom?.setZone(env.get('TZ')).toISODate() ?? day
  return shownOn > day ? shownOn : day
}

/**
 * The last day when a measure can be read. Null for an expulsion, which is never erased.
 */
export function lastDayOf(type: MeasureType, day: string, shownFrom: DateTime | null) {
  if (type === 'expulsion') return null
  return endOfYear(readingDay(day, shownFrom), YEARS[type] ?? 0)
}

export const lastDayOfEntry = (day: string, shownFrom: DateTime | null) =>
  endOfYear(readingDay(day, shownFrom))

export const lastDayOfIncident = (day: string) => endOfYear(day, INCIDENT_YEARS)
