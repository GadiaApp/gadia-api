import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import Timetable from '#models/timetable'
import { schoolTime } from '#services/calendar'
import { loadCalendar, loadStored, loadVersions } from '#services/occurrences/load'
import { listPlanned, planOccurrences } from '#services/occurrences/plan'
import { writePlan } from '#services/occurrences/write'

type Period = Pick<Timetable, 'id' | 'startsOn' | 'endsOn'>

/**
 * Compares the real lessons to come with those of the given timetables. A lesson
 * of the past can still have been moved to a day to come.
 */
export async function preparePlan(
  schoolYearId: string,
  timetables: Period[],
  client: QueryClientContract,
  courseIds?: string[]
) {
  const now = schoolTime()
  const stored = await loadStored(schoolYearId, now, client, courseIds)
  const from = stored.reduce(
    (first, { plannedOn }) => (plannedOn < first ? plannedOn : first),
    now.day
  )
  const versions = await loadVersions(timetables, client, courseIds)
  const calendar = await loadCalendar(schoolYearId, client)
  return planOccurrences(listPlanned(versions, calendar, from), stored, now)
}

/**
 * Brings the real lessons to come up to date after a change of the calendar or
 * of a course. A lesson changed by hand that no longer takes place is cancelled,
 * never erased. The caller holds the lock of the year.
 */
export async function syncOccurrences(
  schoolYearId: string,
  trx: TransactionClientContract,
  courseIds?: string[]
) {
  const published = await Timetable.query({ client: trx }).where({
    schoolYearId,
    state: 'published',
  })
  if (published.length === 0) return
  const { created, updated, removed, lost } = await preparePlan(
    schoolYearId,
    published,
    trx,
    courseIds
  )
  const known = new Set(updated.map(({ id }) => id))
  const cancelled = lost
    .filter(({ id, isCancelled }) => !known.has(id) && !isCancelled)
    .map((one) => ({ ...one, isCancelled: true }))
  const changes = { created, updated: [...updated, ...cancelled], removed, lost }
  await writePlan(changes, schoolYearId, trx)
}
