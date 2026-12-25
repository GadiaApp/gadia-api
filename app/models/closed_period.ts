import { column } from '@adonisjs/lucid/orm'
import { dayColumn } from '#models/day_column'
import UuidModel from '#models/uuid_model'

/**
 * Holidays, or a single day without lessons. Two of them can cross: a public
 * holiday often falls during the holidays.
 */
export default class ClosedPeriod extends UuidModel {
  @column()
  declare schoolYearId: string

  @column()
  declare name: string

  @dayColumn()
  declare startsOn: string

  @dayColumn()
  declare endsOn: string
}
