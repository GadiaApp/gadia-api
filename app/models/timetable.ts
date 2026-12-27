import { belongsTo, hasMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, HasMany } from '@adonisjs/lucid/types/relations'
import { TimetableSchema } from '#database/schema'
import Lesson from '#models/lesson'
import Person from '#models/person'

export type TimetableState = 'draft' | 'published' | 'archived'

/**
 * A typical week that applies between two days. A school keeps several drafts.
 */
export default class Timetable extends TimetableSchema {
  declare state: TimetableState

  @belongsTo(() => Person, { foreignKey: 'publishedBy' })
  declare publisher: BelongsTo<typeof Person>

  @hasMany(() => Lesson)
  declare lessons: HasMany<typeof Lesson>
}
