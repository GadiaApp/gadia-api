import { column } from '@adonisjs/lucid/orm'
import UuidModel from '#models/uuid_model'

/**
 * Between these two hours, everybody has this time free in one piece.
 */
export default class LunchRule extends UuidModel {
  @column()
  declare schoolYearId: string

  @column()
  declare startMinute: number

  @column()
  declare endMinute: number

  @column()
  declare freeMinutes: number

  @column()
  declare isRequired: boolean
}
