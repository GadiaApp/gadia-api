import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Grant } from '#contracts/rights'
import { AbsenceReasonMissing, AbsenceReasonRefused } from '#exceptions/attendance_exceptions'
import type Absence from '#models/absence'
import AbsenceReason from '#models/absence_reason'
import type { Decision } from '#services/absences/reconcile'
import { type AbsenceSeen, openSeen } from '#services/absences/seen_absences'
import type { Rights } from '#services/rights_service'

/**
 * Writes the same decision on several absences, or on none of them. Each one has to be as it
 * was read. Returns the right used for each pupil.
 */
export async function decideAbsences(
  seen: AbsenceSeen[],
  { familyMessage, ...decision }: Partial<Decision> & { familyMessage?: string | null },
  rights: Rights,
  trx: TransactionClientContract
): Promise<Map<string, Grant>> {
  const { rows, used } = await openSeen(seen, rights, trx)
  await checkReason(rows, decision.reasonId, trx)
  for (const row of rows) {
    row.merge({ ...decision, ...questionOf(decision, familyMessage) })
    if (row.schoolState === 'accepted' && !row.reasonId) throw new AbsenceReasonMissing()
    await row
      .merge({
        isToReview: false,
        handledBy: rights.personId,
        handledAt: DateTime.now(),
        version: row.version + 1,
      })
      .save()
  }
  return used
}

/**
 * Asking the family for something opens the absence again. The message goes with the question or
 * with the refusal, and any other decision takes it away.
 */
function questionOf(
  { familyState, schoolState }: Partial<Decision>,
  familyMessage: string | null | undefined
) {
  if (!familyState && !schoolState) return {}
  const isAsked = familyState === 'asked'
  return {
    ...(familyState && { askedAt: isAsked ? DateTime.now() : null }),
    ...(isAsked && { schoolState: schoolState ?? ('open' as const) }),
    familyMessage: familyMessage ?? null,
  }
}

/**
 * A withdrawn reason stays on the absences that have it, and is not given to others. The lock
 * keeps it from being deleted meanwhile.
 */
async function checkReason(
  rows: Absence[],
  reasonId: string | null | undefined,
  trx: TransactionClientContract
) {
  if (!reasonId || rows.every((row) => row.reasonId === reasonId)) return
  const reason = await AbsenceReason.query({ client: trx }).where('id', reasonId).forShare().first()
  if (!reason || reason.withdrawnAt) throw new AbsenceReasonRefused()
}
