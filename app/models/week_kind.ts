import { column } from '@adonisjs/lucid/orm'
import { dayColumn } from '#models/day_column'
import UuidModel from '#models/uuid_model'

export const WEEK_LETTERS = ['a', 'b'] as const

export type WeekLetter = (typeof WEEK_LETTERS)[number]

/**
 * Tells whether a week is a week A or B. A school that does not use them has no
 * row.
 */
export default class WeekKind extends UuidModel {
  @column()
  declare schoolYearId: string

  @dayColumn()
  declare monday: string

  @column()
  declare kind: WeekLetter
}
