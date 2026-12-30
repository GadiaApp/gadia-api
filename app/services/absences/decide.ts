import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Grant } from '#contracts/rights'
import { AbsenceReasonMissing, ArrivalInvalid } from '#exceptions/attendance_exceptions'
import type Absence from '#models/absence'
import { hasPassed, lockLessonsOf, noteArrival } from '#services/absences/arrival'
import { checkReason } from '#services/absences/known_reason'
import type { Decision } from '#services/absences/reconcile'
import SchoolStatements from '#services/absences/school_statements'
import { type AbsenceSeen, openSeen } from '#services/absences/seen_absences'
import { schoolTime } from '#services/calendar'
import type { Rights } from '#services/rights_service'

/**
 * Writes the same decision on several absences, or on none of them. Each one has to be as it
 * was read. "until" tells when the pupil comes, for one absence only: once this minute has passed,
 * the roll calls are corrected. Returns the right used for each pupil.
 */
export async function decideAbsences(
  seen: AbsenceSeen[],
  { familyMessage, until, ...decision }: Omit<Partial<Decision>, 'askedAt'> & { until?: number },
  rights: Rights,
  trx: TransactionClientContract
): Promise<Map<string, Grant>> {
  if (until !== undefined) await lockLessonsOf(seen[0].id, trx)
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
  if (until !== undefined) await endAt(rows[0], until, rights, trx)
  return used
}

async function endAt(row: Absence, until: number, rights: Rights, trx: TransactionClientContract) {
  const statements = new SchoolStatements(rights, trx)
  if (until <= row.startMinute) throw new ArrivalInvalid()
  const isCorrected = hasPassed(row, until) && (await noteArrival(row, until, rights, trx))
  if (!isCorrected && row.heldOn !== schoolTime().day) throw new ArrivalInvalid()
  await statements.expect(row, isCorrected ? null : until)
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
    ...(isAsked && { schoolState: 'open' as const }),
    familyMessage: familyMessage ?? null,
  }
}
