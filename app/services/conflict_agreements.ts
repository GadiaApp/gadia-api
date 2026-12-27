import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { StructureNotFound } from '#exceptions/structure_exceptions'
import ConflictAgreement from '#models/conflict_agreement'
import { lockDraft } from '#services/timetable_manager'

/**
 * A lesson that changes takes the agreements about it away: what was accepted is
 * no longer true.
 */
export async function dropAgreements(lessonIds: string[], trx: TransactionClientContract) {
  await ConflictAgreement.query({ client: trx })
    .whereIn('lessonId', lessonIds)
    .orWhereIn('otherLessonId', lessonIds)
    .delete()
}

/**
 * Returns the timetable of the agreement.
 */
export async function removeAgreement(id: string, trx: TransactionClientContract) {
  const agreement = await ConflictAgreement.find(id, { client: trx })
  if (!agreement) throw new StructureNotFound()
  await lockDraft(agreement.timetableId, trx)
  await agreement.delete()
  return agreement.timetableId
}
