import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { StructureNotFound } from '#exceptions/structure_exceptions'
import LessonLink from '#models/lesson_link'
import { insertLink, type LinkInput } from '#services/lesson_link_writer'
import { lockDraft } from '#services/timetable_manager'

export async function createLink(
  timetableId: string,
  input: LinkInput,
  trx: TransactionClientContract
) {
  await lockDraft(timetableId, trx)
  return insertLink(timetableId, input, trx)
}

/**
 * Returns the timetable of the link.
 */
export async function removeLink(id: string, trx: TransactionClientContract) {
  const link = await LessonLink.find(id, { client: trx })
  if (!link) throw new StructureNotFound()
  await lockDraft(link.timetableId, trx)
  await link.delete()
  return link.timetableId
}
