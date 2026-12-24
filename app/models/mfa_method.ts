import type { DateTime } from 'luxon'
import { column } from '@adonisjs/lucid/orm'
import UuidModel from '#models/uuid_model'

/**
 * Second proof that a person can give after their password
 */
export default class MfaMethod extends UuidModel {
  @column()
  declare accountId: string

  @column()
  declare kind: 'totp'

  /**
   * Encrypted by MfaService
   */
  @column({ serializeAs: null })
  declare secret: string

  /**
   * Step of the last code that was accepted: neither it nor those before can be
   * used again
   */
  @column()
  declare lastUsedStep: number | null

  /**
   * Missing until the first code is given: the method is not asked before
   */
  @column.dateTime()
  declare confirmedAt: DateTime | null
}
