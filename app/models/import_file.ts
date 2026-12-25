import { column } from '@adonisjs/lucid/orm'
import UuidModel from '#models/uuid_model'
import type { Columns, ImportKind } from '#services/import/columns'
import type { OfficialKind } from '#services/import/official/closed_list'

/**
 * The driver would write a list as an array of PostgreSQL
 */
const jsonColumn = () => column({ prepare: (value: unknown) => JSON.stringify(value) })

/**
 * A file of an import. It stays in the database, not with the other files: these
 * are kept for some days after they are removed.
 */
export default class ImportFile extends UuidModel {
  @column()
  declare importId: string

  @column()
  declare name: string

  @column()
  declare kind: ImportKind | OfficialKind

  /**
   * Only in an official file
   */
  @column()
  declare schoolCode: string | null

  /**
   * The CSV file, or the part of an official one that Gadia reads. Heavy:
   * missing from the lists.
   */
  @column({ serializeAs: null })
  declare content: Buffer

  @column()
  declare rowCount: number

  @jsonColumn()
  declare headers: string[]

  /**
   * First values of each column
   */
  @jsonColumn()
  declare examples: string[][]

  /**
   * Field of each column, or null when it is not imported
   */
  @jsonColumn()
  declare columns: Columns
}
