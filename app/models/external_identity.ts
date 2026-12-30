import { belongsTo, column } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { ExternalIdentitySchema } from '#database/schema'
import Account from '#models/account'
import IdentityProvider from '#models/identity_provider'

/**
 * Link between an account and somebody whom a provider knows. A parent who
 * teaches has two of them.
 */
export default class ExternalIdentity extends ExternalIdentitySchema {
  /**
   * Name of the person for the provider, that never changes
   */
  @column({ serializeAs: null })
  declare subject: string

  @belongsTo(() => Account)
  declare account: BelongsTo<typeof Account>

  @belongsTo(() => IdentityProvider, { foreignKey: 'providerId' })
  declare provider: BelongsTo<typeof IdentityProvider>
}
