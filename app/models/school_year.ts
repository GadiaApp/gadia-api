import { column } from '@adonisjs/lucid/orm'
import { dayColumn } from '#models/day_column'
import UuidModel from '#models/uuid_model'

/**
 * The current year is the one that contains the current day.
 */
export default class SchoolYear extends UuidModel {
  @column()
  declare name: string

  @dayColumn()
  declare startsOn: string

  @dayColumn()
  declare endsOn: string
}
