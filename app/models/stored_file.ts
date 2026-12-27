import { column } from '@adonisjs/lucid/orm'
import { StoredFileSchema } from '#database/schema'

/**
 * Describes a file. Its content is on the disk and never changes.
 */
export default class StoredFile extends StoredFileSchema {
  static selfAssignPrimaryKey = true

  /**
   * PostgreSQL returns bigint values as strings
   */
  @column({ consume: Number })
  declare size: number

  /**
   * Path of the content on the disk
   */
  get key() {
    return `files/${this.id.slice(0, 2)}/${this.id}`
  }
}
