import type { DateTime } from 'luxon'
import { belongsTo, column, hasMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, HasMany } from '@adonisjs/lucid/types/relations'
import ImportFile from '#models/import_file'
import Person from '#models/person'
import UuidModel from '#models/uuid_model'

/**
 * - draft: receives its files, nothing is written in the school
 * - cancelled: given up by somebody
 * - expired: left aside for too long
 */
export type ImportState = 'draft' | 'cancelled' | 'expired'

/**
 * Files that a school brings to create or change its people and classes.
 */
export default class Import extends UuidModel {
  @column()
  declare schoolYearId: string

  @column()
  declare authorId: string

  @column()
  declare source: 'csv'

  @column()
  declare state: ImportState

  /**
   * When its files are erased, if nobody has finished it
   */
  @column.dateTime()
  declare expiresAt: DateTime

  @belongsTo(() => Person, { foreignKey: 'authorId' })
  declare author: BelongsTo<typeof Person>

  @hasMany(() => ImportFile)
  declare files: HasMany<typeof ImportFile>
}
