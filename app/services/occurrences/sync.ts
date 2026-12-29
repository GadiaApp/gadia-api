import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import Timetable from '#models/timetable'
import { schoolTime } from '#services/calendar'
import { nextMorning } from '#services/disconnection'
import { holdBack } from '#services/occurrences/hold_back'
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

const CLOSED_EXTRAS = `
  select o.id from occurrences o join school_years y on y.id = o.school_year_id
  where o.school_year_id = :year and o.is_extra and not o.is_cancelled
    and (o.held_on, o.start_minute) > (:day, :minute)
    and (o.held_on not between y.starts_on and y.ends_on or exists (
      select from closed_periods c where c.school_year_id = y.id
        and o.held_on between c.starts_on and c.ends_on))`

/**
 * No timetable has the extra lessons: only a day without any lesson stops them. They stay, as
 * cancelled, so that whoever added them knows it.
 */
async function cancelClosedExtras(schoolYearId: string, trx: TransactionClientContract) {
  const { rows } = await trx.rawQuery(CLOSED_EXTRAS, { year: schoolYearId, ...schoolTime() })
  const ids = rows.map(({ id }: { id: string }) => id)
  if (ids.length === 0) return
  const shownAt = nextMorning()
  await holdBack(ids, shownAt, trx)
  await trx
    .from('occurrences')
    .whereIn('id', ids)
    .update({
      is_cancelled: true,
      shown_at: shownAt?.toJSDate() ?? null,
      version: trx.raw('version + 1'),
    })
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
  await cancelClosedExtras(schoolYearId, trx)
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
