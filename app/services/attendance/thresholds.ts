import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import ThresholdFollowUp from '#models/threshold_follow_up'
import { openPupil } from '#services/absences/exemptions'
import { daysOfMonth } from '#services/attendance/half_day_board'
import type { Rights } from '#services/rights_service'

interface FollowUp {
  pupilId: string
  threshold: number
  isHandled: boolean
}

/**
 * Remembers that somebody has looked after a pupil for this month, or forgets it. The first
 * one to do it stays written.
 */
export async function followThreshold(
  month: string,
  { pupilId, threshold, isHandled }: FollowUp,
  rights: Rights,
  trx: TransactionClientContract
) {
  const grant = await openPupil(pupilId, rights, trx)
  const key = { pupilId, month: daysOfMonth(month).from }
  if (isHandled) {
    const author = { authorId: rights.personId }
    await ThresholdFollowUp.firstOrCreate({ ...key, threshold }, author, { client: trx })
  } else {
    await ThresholdFollowUp.query({ client: trx })
      .where(key)
      .where('threshold', '>=', threshold)
      .delete()
  }
  return { pupilId, grant }
}
