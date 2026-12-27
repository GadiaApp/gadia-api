import { belongsTo } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { TeachingSchema } from '#database/schema'
import Course from '#models/course'
import Person from '#models/person'

/**
 * Who teaches a course, and when. Only this link gives rights on its pupils.
 */
export default class Teaching extends TeachingSchema {
  @belongsTo(() => Person, { foreignKey: 'teacherId' })
  declare teacher: BelongsTo<typeof Person>

  @belongsTo(() => Course)
  declare course: BelongsTo<typeof Course>
}
