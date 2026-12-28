import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Grant } from '#contracts/rights'
import {
  AbsenceChanged,
  AbsenceReasonMissing,
  AbsenceReasonRefused,
} from '#exceptions/attendance_exceptions'
import { AbsenceNotFound } from '#exceptions/day_exceptions'
import { OwnFamily } from '#exceptions/management_exceptions'
import Absence from '#models/absence'
import AbsenceReason from '#models/absence_reason'
import type { Decision } from '#services/absences/reconcile'
import { lockPupils } from '#services/absences/refresh'
import FamilyService from '#services/family_service'
import type { Rights } from '#services/rights_service'

export interface AbsenceSeen {
  id: string
  version: number
}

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
  const ids = seen.map(({ id }) => id)
  const read = () => Absence.query({ client: trx }).whereIn('id', ids)
  const known = await read()
  const pupilIds = [...new Set(known.map(({ pupilId }) => pupilId))]
  await lockPupils(pupilIds, trx)

  const used = await rights.explainEach('attendance.handle', pupilIds, trx)
  if (pupilIds.length === 0 || used.size < pupilIds.length) throw new AbsenceNotFound()
  const family = await new FamilyService(trx).relativesOf(rights.personId)
  const relative = pupilIds.find((id) => id === rights.personId || family.has(id))
  if (relative) throw new OwnFamily(relative)

  const versions = new Map(seen.map(({ id, version }) => [id, version]))
  const rows = await read()
  const isCurrent = (row: Absence) => row.voidedAt === null && row.version === versions.get(row.id)
  if (rows.length < ids.length || !rows.every(isCurrent)) throw new AbsenceChanged()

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
 * Asking the family for something opens the absence again, and any other state ends the question
 */
function questionOf(
  { familyState, schoolState }: Partial<Decision>,
  familyMessage: string | null | undefined
) {
  if (!familyState) return {}
  if (familyState !== 'asked') return { familyMessage: null, askedAt: null }
  return {
    familyMessage: familyMessage ?? null,
    askedAt: DateTime.now(),
    schoolState: schoolState ?? ('open' as const),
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
