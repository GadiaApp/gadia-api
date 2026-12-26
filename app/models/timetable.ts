import { column, hasMany } from '@adonisjs/lucid/orm'
import type { HasMany } from '@adonisjs/lucid/types/relations'
import { dayColumn } from '#models/day_column'
import Lesson from '#models/lesson'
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

  @hasMany(() => Lesson)
  declare lessons: HasMany<typeof Lesson>
}
