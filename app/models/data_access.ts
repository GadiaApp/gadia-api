import { randomUUID } from 'node:crypto'
import { beforeCreate } from '@adonisjs/lucid/orm'
import { DataAccessSchema } from '#database/schema'
import type { Target } from '#contracts/logs'
import type { Action } from '#contracts/rights'

/**
 * Tells who read or changed what, never the data itself
 */
export default class DataAccess extends DataAccessSchema {
  static table = 'data_accesses'
  static selfAssignPrimaryKey = true

  /**
   * Person in whose name it was read, when the right was lent
   */
  declare lentBy: string | null

  declare action: Action

  /**
   * Missing when the person was refused before the target was read
   */
  declare targetKind: Target['kind'] | null

  /**
   * Lines written to a file, or null for what was only shown
   */
  declare exportedRows: number | null

  @beforeCreate()
  static assignId(row: DataAccess) {
    row.id ??= randomUUID()
  }
}
