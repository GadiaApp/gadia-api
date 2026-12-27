import { belongsTo } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { ConflictAgreementSchema } from '#database/schema'
import Person from '#models/person'

export const CONFLICT_CODES = ['teacher_busy', 'pupils_busy', 'room_busy'] as const

export type ConflictCode = (typeof CONFLICT_CODES)[number]

/**
 * Somebody accepts that two lessons take place at once, such as two classes
 * together in the gymnasium. It is over as soon as one of them changes.
 */
export default class ConflictAgreement extends ConflictAgreementSchema {
  declare code: ConflictCode

  /**
   * The teacher or the room. Empty for pupils.
   */
  declare targetId: string | null

  /**
   * The lowest of the two identifiers
   */
  declare lessonId: string

  @belongsTo(() => Person, { foreignKey: 'acceptedBy' })
  declare author: BelongsTo<typeof Person>
}
