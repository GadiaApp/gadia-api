import type { DateTime } from 'luxon'
import { belongsTo, column, hasMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, HasMany } from '@adonisjs/lucid/types/relations'
import { dayColumn } from '#models/day_column'
import DelegationAction from '#models/delegation_action'
import Person from '#models/person'
import UuidModel from '#models/uuid_model'

/**
 * Rights that a person lends to a colleague between two days
 */
export default class Delegation extends UuidModel {
  @column()
  declare lenderId: string

  @column()
  declare borrowerId: string

  @belongsTo(() => Person, { foreignKey: 'lenderId' })
  declare lender: BelongsTo<typeof Person>

  @belongsTo(() => Person, { foreignKey: 'borrowerId' })
  declare borrower: BelongsTo<typeof Person>

  @hasMany(() => DelegationAction)
  declare actions: HasMany<typeof DelegationAction>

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
