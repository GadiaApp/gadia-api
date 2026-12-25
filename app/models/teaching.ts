import { belongsTo, column } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import Course from '#models/course'
import { dayColumn } from '#models/day_column'
import Person from '#models/person'
import UuidModel from '#models/uuid_model'

/**
 * Who teaches a course, and when. Only this link gives rights on its pupils.
 */
export default class Teaching extends UuidModel {
  @column()
  declare teacherId: string

  @column()
  declare courseId: string

  @dayColumn()
  declare startsOn: string

  @dayColumn()
  declare endsOn: string | null

  @belongsTo(() => Person, { foreignKey: 'teacherId' })
  declare teacher: BelongsTo<typeof Person>

  @belongsTo(() => Course)
  declare course: BelongsTo<typeof Course>
}
