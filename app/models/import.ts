import type { DateTime } from 'luxon'
import { belongsTo, column, hasMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, HasMany } from '@adonisjs/lucid/types/relations'
import ImportFile from '#models/import_file'
import Person from '#models/person'
import UuidModel from '#models/uuid_model'
import type { ItemAction, ItemSubject } from '#services/import/plan_types'

/**
 * - csv: from a spreadsheet, whose columns are chosen
 * - official: from SIECLE and STS-Web
 */
export const IMPORT_SOURCES = ['csv', 'official'] as const
export type ImportSource = (typeof IMPORT_SOURCES)[number]

/**
 * - draft: receives its files, nothing is written in the school
 * - checking: a job compares the files with the school
 * - ready: the preview can be read
 * - applying: a job writes everything in the school
 * - applied: done, only its counts are left
 * - cancelled: given up by somebody
 * - expired: left aside for too long
 */
export type ImportState =
  | 'draft'
  | 'checking'
  | 'ready'
  | 'applying'
  | 'applied'
  | 'cancelled'
  | 'expired'

export const OPEN_STATES = ['draft', 'checking', 'ready', 'applying'] as const
export const isOpen = (state: ImportState) => (OPEN_STATES as readonly string[]).includes(state)

/**
 * A job works on it: nothing can change until it ends
 */
export const isBusy = (state: ImportState) => state === 'checking' || state === 'applying'

/**
 * - CHECK_FAILED: the files could not be compared
 * - APPLY_FAILED: nothing was written
 * - SCHOOL_CHANGED: nothing was written either, and the preview is a new one
 */
export type ImportFailure = 'CHECK_FAILED' | 'APPLY_FAILED' | 'SCHOOL_CHANGED'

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
  declare source: ImportSource

  @column()
  declare state: ImportState

  /**
   * Who asked for the preview: it depends on their family and their loans
   */
  @column()
  declare checkerId: string | null

  /**
   * Why the last job stopped
   */
  @column()
  declare failure: ImportFailure | null

  /**
   * Tells this preview from any other
   */
  @column()
  declare fingerprint: string | null

  /**
   * How many people somebody still has to recognize
   */
  @column()
  declare openDoubts: number

  @column.dateTime()
  declare appliedAt: DateTime | null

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
