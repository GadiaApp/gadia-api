import { randomUUID } from 'node:crypto'
import type { DateTime } from 'luxon'
import { BaseModel, beforeCreate, belongsTo, column } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import Account from '#models/account'

export default class Session extends BaseModel {
  static selfAssignPrimaryKey = true

  @column({ isPrimary: true })
  declare id: string

  @column()
  declare accountId: string

  @column({ serializeAs: null })
  declare tokenHash: string

  /**
   * Opened on a computer that several people use
   */
  @column()
  declare isShared: boolean

  @column()
  declare userAgent: string | null

  @column.dateTime()
  declare lastSeenAt: DateTime

  /**
   * Missing while the second step is awaited
   */
  @column.dateTime()
  declare verifiedAt: DateTime | null

  /**
   * Last time the person proved who they are, with a password or a code
   */
  @column.dateTime()
  declare provedAt: DateTime | null

  @column.dateTime()
  declare createdAt: DateTime

  @belongsTo(() => Account)
  declare account: BelongsTo<typeof Account>

  @beforeCreate()
  static assignId(row: Session) {
    row.id ??= randomUUID()
  }
}
