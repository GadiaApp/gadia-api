import { column } from '@adonisjs/lucid/orm'
import UuidModel from '#models/uuid_model'

/**
 * How much of a subject the same pupils have in a day. A class can have its own
 * limit, or none at all when both values are empty.
 */
export default class SubjectLimit extends UuidModel {
  @column()
  declare schoolYearId: string

  @column()
  declare subjectId: string

  @column()
  declare groupId: string | null

  @column()
  declare dayLessons: number | null

  @column()
  declare dayMinutes: number | null

  @column()
  declare isRequired: boolean
}
