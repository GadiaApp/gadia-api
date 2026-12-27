import { randomUUID } from 'node:crypto'
import { beforeCreate } from '@adonisjs/lucid/orm'
import { SecurityEventSchema } from '#database/schema'
import type { SecurityEventKind } from '#contracts/logs'

/**
 * Line of the security log. No code changes a line once it is written.
 */
export default class SecurityEvent extends SecurityEventSchema {
  static selfAssignPrimaryKey = true

  declare kind: SecurityEventKind

  /**
   * Whose account or rights it is about
   */
  declare personId: string | null

  /**
   * Network only
   */
  declare address: string | null

  /**
   * What was given or changed, such as the name of a role
   */
  declare detail: string | null

  @beforeCreate()
  static assignId(row: SecurityEvent) {
    row.id ??= randomUUID()
  }
}
