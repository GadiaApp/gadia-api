import { DateTime } from 'luxon'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type { MeasureType } from '#contracts/pupil_record'
import SchoolYear from '#models/school_year'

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

/**
 * Last day of the school year of a day, some years later. Between two years, the summer belongs to
 * the one that is over.
 */
async function endOfYear(day: string, later: number, client: QueryClientContract) {
  const year = await SchoolYear.query({ client })
    .where('startsOn', '<=', day)
    .orderBy('startsOn', 'desc')
    .first()
  const last = year && year.endsOn > day ? year.endsOn : day
  return DateTime.fromISO(last, { zone: 'utc' }).plus({ years: later }).toISODate()!
}

/**
 * The last day when a measure can be read. Null for an expulsion, which is never erased.
 */
export async function lastDayOf(type: MeasureType, givenOn: string, client: QueryClientContract) {
  if (type === 'expulsion') return null
  return endOfYear(givenOn, YEARS[type] ?? 0, client)
}

export const lastDayOfEntry = (day: string, client: QueryClientContract) =>
  endOfYear(day, 0, client)

export const lastDayOfIncident = (day: string, client: QueryClientContract) =>
  endOfYear(day, INCIDENT_YEARS, client)
