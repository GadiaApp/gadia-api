import type { DateTime } from 'luxon'
import { belongsTo, column, hasMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, HasMany } from '@adonisjs/lucid/types/relations'
import { dayColumn } from '#models/day_column'
import Lesson from '#models/lesson'
import Person from '#models/person'
import UuidModel from '#models/uuid_model'

export type TimetableState = 'draft' | 'published' | 'archived'

/**
 * A typical week that applies between two days. A school keeps several drafts.
 */
export default class Timetable extends UuidModel {
  @column()
  declare schoolYearId: string

  @column()
  declare name: string

  @dayColumn()
  declare startsOn: string

  @dayColumn()
  declare endsOn: string

  @column()
  declare state: TimetableState

  @column()
  declare version: number

  @column()
  declare publishedBy: string | null

  @column.dateTime()
  declare publishedAt: DateTime | null

  @belongsTo(() => Person, { foreignKey: 'publishedBy' })
  declare publisher: BelongsTo<typeof Person>

  @hasMany(() => Lesson)
  declare lessons: HasMany<typeof Lesson>
}
