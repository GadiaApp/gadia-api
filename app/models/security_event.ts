import { randomUUID } from 'node:crypto'
import type { DateTime } from 'luxon'
import { BaseModel, beforeCreate, column } from '@adonisjs/lucid/orm'
import type { SecurityEventKind } from '#contracts/logs'

/**
 * Line of the security log. No code changes a line once it is written.
 */
export default class SecurityEvent extends BaseModel {
  static selfAssignPrimaryKey = true

  @column({ isPrimary: true })
  declare id: string

  @column()
  declare kind: SecurityEventKind

  /**
   * Whose account or rights it is about
   */
  @column()
  declare personId: string | null

  @column()
  declare actorId: string | null

  /**
   * Network only
   */
  @column()
  declare address: string | null

  @column()
  declare userAgent: string | null

  /**
   * What was given or changed, such as the name of a role
   */
  @column()
  declare detail: string | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @beforeCreate()
  static assignId(row: SecurityEvent) {
    row.id ??= randomUUID()
  }
}
