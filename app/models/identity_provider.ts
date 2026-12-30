import { column } from '@adonisjs/lucid/orm'
import { IdentityProviderSchema } from '#database/schema'

/**
 * Service that already knows the people of the school, such as its portal. It
 * tells who comes in, and Gadia alone decides what they see.
 */
export default class IdentityProvider extends IdentityProviderSchema {
  /**
   * Encrypted: only the server reads it
   */
  @column({ serializeAs: null })
  declare clientSecret: string
}
