import type { DateTime } from 'luxon'
import { belongsTo, hasMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, HasMany } from '@adonisjs/lucid/types/relations'
import { DelegationSchema } from '#database/schema'
import DelegationAction from '#models/delegation_action'
import Person from '#models/person'

/**
 * Rights that a person lends to a colleague between two days
 */
export default class Delegation extends DelegationSchema {
  @belongsTo(() => Person, { foreignKey: 'lenderId' })
  declare lender: BelongsTo<typeof Person>

  @belongsTo(() => Person, { foreignKey: 'borrowerId' })
  declare borrower: BelongsTo<typeof Person>

  @hasMany(() => DelegationAction)
  declare actions: HasMany<typeof DelegationAction>

  /**
   * Set when the lender takes the rights back before the last day
   */
  declare revokedAt: DateTime | null
}
