import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { AbsenceReasonRefused } from '#exceptions/attendance_exceptions'
import type Absence from '#models/absence'
import AbsenceReason from '#models/absence_reason'

/**
 * A withdrawn reason stays on the absences that have it, and is not given to others. The lock
 * keeps it from being deleted meanwhile.
 */
export async function checkReason(
  rows: Absence[],
  reasonId: string | null | undefined,
  trx: TransactionClientContract
) {
  if (!reasonId || rows.every((row) => row.reasonId === reasonId)) return
  const reason = await AbsenceReason.query({ client: trx }).where('id', reasonId).forShare().first()
  if (!reason || reason.withdrawnAt) throw new AbsenceReasonRefused()
}
