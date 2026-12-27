import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import LessonLink, { type LinkKind } from '#models/lesson_link'

export interface LinkInput {
  kind: LinkKind
  isRequired: boolean

  /**
   * In their order, for those that come one after the other
   */
  lessonIds: string[]
}

/**
 * PostgreSQL refuses a lesson of another timetable.
 */
export async function insertLink(
  timetableId: string,
  { lessonIds, ...values }: LinkInput,
  trx: TransactionClientContract
) {
  const link = await LessonLink.create({ timetableId, ...values }, { client: trx })
  const members = lessonIds.map((id, rank) => [id, { rank, timetable_id: timetableId }])
  await link.related('lessons').attach(Object.fromEntries(members), trx)
  return link.id
}
