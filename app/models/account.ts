import { belongsTo, column } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { AccountSchema } from '#database/schema'
import Person from '#models/person'

export type AccountStatus = 'pending' | 'active' | 'disabled'

export default class Account extends AccountSchema {
  @column({ serializeAs: null })
  declare passwordHash: string | null

  declare status: AccountStatus

  /**
   * Chosen and verified by the person, unlike their contact email
   */
  declare recoveryEmail: string | null

  @belongsTo(() => Person)
  declare person: BelongsTo<typeof Person>
}
