import type { DateTime } from 'luxon'
import { belongsTo, column } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import Person from '#models/person'
import UuidModel from '#models/uuid_model'

export type AccountStatus = 'pending' | 'active' | 'disabled'

export default class Account extends UuidModel {
  @column()
  declare personId: string

  @column()
  declare login: string

  @column({ serializeAs: null })
  declare passwordHash: string | null

  @column()
  declare status: AccountStatus

  /**
   * Chosen and verified by the person, unlike their contact email
   */
  @column()
  declare recoveryEmail: string | null

  @column.dateTime()
  declare recoveryEmailVerifiedAt: DateTime | null

  @belongsTo(() => Person)
  declare person: BelongsTo<typeof Person>
}
