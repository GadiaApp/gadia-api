import type { DateTime } from 'luxon'
import { belongsTo, column, hasMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, HasMany } from '@adonisjs/lucid/types/relations'
import ImportFile from '#models/import_file'
import Person from '#models/person'
import UuidModel from '#models/uuid_model'
import type { ItemAction, ItemSubject } from '#services/import/plan_types'

/**
 * - draft: receives its files, nothing is written in the school
 * - checking: a job compares the files with the school
 * - ready: the preview can be read
 * - cancelled: given up by somebody
 * - expired: left aside for too long
 */
export type ImportState = 'draft' | 'checking' | 'ready' | 'cancelled' | 'expired'

export const OPEN_STATES = ['draft', 'checking', 'ready'] as const
export const isOpen = (state: ImportState) => (OPEN_STATES as readonly string[]).includes(state)

/**
 * How many items of each sort the preview has. Kept without the items.
 */
export interface ItemCount {
  subject: ItemSubject
  action: ItemAction
  count: number
}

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
   * Who asked for the preview: it depends on their family and their loans
   */
  @column()
  declare checkerId: string | null

  /**
   * Why the last check stopped
   */
  @column()
  declare failure: 'CHECK_FAILED' | null

  @column({ prepare: (value: unknown) => value && JSON.stringify(value) })
  declare counts: ItemCount[] | null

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
