import type { DateTime } from 'luxon'
import { BaseModel, column } from '@adonisjs/lucid/orm'

/**
 * Describes a file. Its content is on the disk and never changes.
 */
export default class StoredFile extends BaseModel {
  static selfAssignPrimaryKey = true

  @column({ isPrimary: true })
  declare id: string

  @column()
  declare name: string

  @column()
  declare contentType: string

  /**
   * PostgreSQL returns bigint values as strings
   */
  @column({ consume: Number })
  declare size: number

  @column({ columnName: 'sha256' })
  declare sha256: string

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime

  @column.dateTime()
  declare deletedAt: DateTime | null

  /**
   * Path of the content on the disk
   */
  get key() {
    return `files/${this.id.slice(0, 2)}/${this.id}`
  }
}
