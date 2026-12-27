import type { DateTime } from 'luxon'
import { column } from '@adonisjs/lucid/orm'
import { dayColumn } from '#models/day_column'
import UuidModel from '#models/uuid_model'

export const CLOSURE_KINDS = ['holidays', 'public_holiday', 'bridge'] as const

export type ClosureKind = (typeof CLOSURE_KINDS)[number]

/**
 * Holidays, or a single day without lessons. Two of them can cross: a public
 * holiday often falls during the holidays.
 */
export default class ClosedPeriod extends UuidModel {
  @column()
  declare schoolYearId: string

  @column()
  declare name: string

  @column()
  declare kind: ClosureKind

  @dayColumn()
  declare startsOn: string

  @dayColumn()
  declare endsOn: string

  /**
   * When the families see it, as the lessons that it removes. Null for at once.
   */
  @column.dateTime()
  declare shownAt: DateTime | null
}
