import { column } from '@adonisjs/lucid/orm'
import UuidModel from '#models/uuid_model'
import type { Columns, ImportKind } from '#services/import/columns'
import type { OfficialKind } from '#services/import/official/closed_list'
import { openContent, sealContent } from '#services/import/sealed_content'

/**
 * The driver would write a list as an array of PostgreSQL
 */
const jsonColumn = () => column({ prepare: (value: unknown) => JSON.stringify(value) })

const sealJson = (value: unknown) =>
  JSON.stringify(sealContent(Buffer.from(JSON.stringify(value))).toString('base64'))

const openJson = (sealed: string) =>
  JSON.parse(openContent(Buffer.from(sealed, 'base64')).toString())

/**
 * A file of an import. It stays in the database, not with the other files: these
 * are kept for some days after they are removed.
 */
export default class ImportFile extends UuidModel {
  @column()
  declare importId: string

  @column()
  declare uploaderId: string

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
   * missing from the lists. Encrypted in the database.
   */
  @column({
    serializeAs: null,
    prepare: sealContent,
    consume: (sealed?: Buffer) => sealed && openContent(sealed),
  })
  declare content: Buffer

  @column()
  declare rowCount: number

  /**
   * Encrypted: a file without headers starts with a person.
   */
  @column({ prepare: sealJson, consume: (sealed?: string) => sealed && openJson(sealed) })
  declare headers: string[]

  /**
   * First values of each column, encrypted too
   */
  @column({ prepare: sealJson, consume: (sealed?: string) => sealed && openJson(sealed) })
  declare examples: string[][]

  /**
   * Field of each column, or null when it is not imported
   */
  @jsonColumn()
  declare columns: Columns
}
