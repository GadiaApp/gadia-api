import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { AbsenceTooLong } from '#exceptions/day_exceptions'
import { PupilNotFound } from '#exceptions/rights_exceptions'
import Absence from '#models/absence'
import Enrolment from '#models/enrolment'
import SchoolYear from '#models/school_year'
import { type Period, touches } from '#services/absences/statements'
import { activeOn } from '#services/calendar'

const MOST_DAYS = 60

/**
 * It stays in the current school year, or in one to come
 */
export async function checkPeriod(
  { startsOn, startMinute, endsOn, endMinute }: Period,
  today: string,
  client: TransactionClientContract
) {
  const days = DateTime.fromISO(endsOn).diff(DateTime.fromISO(startsOn), 'days').days
  const isBackwards = days < 0 || (days === 0 && endMinute <= startMinute)
  if (isBackwards || days >= MOST_DAYS) throw new AbsenceTooLong()
  const current = await SchoolYear.query({ client })
    .where('startsOn', '<=', today)
    .orderBy('startsOn', 'desc')
    .first()
  const year = await SchoolYear.query({ client })
    .where('startsOn', '<=', startsOn)
    .where('endsOn', '>=', endsOn)
    .first()
  if (!year || (current && year.startsOn < current.startsOn)) throw new AbsenceTooLong()
}

/**
 * What concerns a pupil who has left is still read, but nothing more is said of the days that
 * follow
 */
export async function checkIsHere(
  pupilId: string,
  { startsOn, endsOn }: Period,
  client: TransactionClientContract
) {
  for (const day of [startsOn, endsOn]) {
    const query = Enrolment.query({ client }).where({ pupilId })
    if (!(await activeOn(query, day).first())) throw new PupilNotFound()
  }
}

/**
 * Finds the absences that a period is about
 */
export async function absencesDuring(
  pupilId: string,
  period: Period,
  client: TransactionClientContract
) {
  const rows = await Absence.query({ client })
    .where({ pupilId })
    .whereNull('voidedAt')
    .whereBetween('heldOn', [period.startsOn, period.endsOn])
  return rows.filter((row) => touches(period, row))
}

/**
 * Whoever was about to decide has to read the absence again
 */
export async function renew(absences: Absence[]) {
  for (const row of absences) await row.merge({ version: row.version + 1 }).save()
}
