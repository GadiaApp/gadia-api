import { DateTime } from 'luxon'
import { belongsTo, column } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import Person from '#models/person'
import UuidModel from '#models/uuid_model'

export const CONFLICT_CODES = ['teacher_busy', 'pupils_busy', 'room_busy'] as const

export type ConflictCode = (typeof CONFLICT_CODES)[number]

/**
 * Somebody accepts that two lessons take place at once, such as two classes
 * together in the gymnasium. It is over as soon as one of them changes.
 */
export default class ConflictAgreement extends UuidModel {
  @column()
  declare timetableId: string

  @column()
  declare code: ConflictCode

  /**
   * The teacher or the room. Empty for pupils.
   */
  @column()
  declare targetId: string | null

  /**
   * The lowest of the two identifiers
   */
  @column()
  declare lessonId: string

  @column()
  declare otherLessonId: string

  @column()
  declare acceptedBy: string

  @belongsTo(() => Person, { foreignKey: 'acceptedBy' })
  declare author: BelongsTo<typeof Person>

  @column.dateTime()
  declare acceptedAt: DateTime
}
