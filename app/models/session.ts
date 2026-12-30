import { randomUUID } from 'node:crypto'
import type { DateTime } from 'luxon'
import { beforeCreate, belongsTo, column } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { SessionSchema } from '#database/schema'
import Account from '#models/account'
import ExternalIdentity from '#models/external_identity'

export default class Session extends SessionSchema {
  static selfAssignPrimaryKey = true

  @column({ serializeAs: null })
  declare tokenHash: string

  /**
   * Opened on a computer that several people use
   */
  declare isShared: boolean

  /**
   * Missing while the second step is awaited
   */
  declare verifiedAt: DateTime | null

  /**
   * Last time the person proved who they are, with a password or a code
   */
  declare provedAt: DateTime | null

  /**
   * Link that opened it, or null for a Gadia account
   */
  declare externalIdentityId: string | null

  @column({ serializeAs: null })
  declare providerSessionHash: string | null

  @belongsTo(() => ExternalIdentity)
  declare externalIdentity: BelongsTo<typeof ExternalIdentity>

  @belongsTo(() => Account)
  declare account: BelongsTo<typeof Account>

  @beforeCreate()
  static assignId(row: Session) {
    row.id ??= randomUUID()
  }
}
