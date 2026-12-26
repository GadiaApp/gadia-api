import { randomUUID } from 'node:crypto'
import type { DateTime } from 'luxon'
import { BaseModel, beforeCreate, column } from '@adonisjs/lucid/orm'
import type { Target } from '#contracts/logs'
import type { Action } from '#contracts/rights'

/**
 * Tells who read or changed what, never the data itself
 */
export default class DataAccess extends BaseModel {
  static table = 'data_accesses'
  static selfAssignPrimaryKey = true

  @column({ isPrimary: true })
  declare id: string

  @column()
  declare personId: string

  /**
   * Person in whose name it was read, when the right was lent
   */
  @column()
  declare lentBy: string | null

  @column()
  declare action: Action

  /**
   * Missing when the person was refused before the target was read
   */
  @column()
  declare targetKind: Target['kind'] | null

  @column()
  declare targetId: string | null

  @column()
  declare isRefused: boolean

  @column()
  declare isChange: boolean

  /**
   * Lines written to a file, or null for what was only shown
   */
  @column()
  declare exportedRows: number | null

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @beforeCreate()
  static assignId(row: DataAccess) {
    row.id ??= randomUUID()
  }
}
