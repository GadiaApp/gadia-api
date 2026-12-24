import type { DateTime } from 'luxon'
import { column } from '@adonisjs/lucid/orm'
import { dayColumn } from '#models/day_column'
import UuidModel from '#models/uuid_model'

/**
 * Rights that a person lends to a colleague between two days
 */
export default class Delegation extends UuidModel {
  @column()
  declare lenderId: string

  @column()
  declare borrowerId: string

  @dayColumn()
  declare startsOn: string

  @dayColumn()
  declare endsOn: string

  /**
   * Set when the lender takes the rights back before the last day
   */
  @column.dateTime()
  declare revokedAt: DateTime | null
}
