import { column } from '@adonisjs/lucid/orm'
import UuidModel from '#models/uuid_model'

export const AUDIENCES = ['teacher', 'class'] as const

export type Audience = (typeof AUDIENCES)[number]

/**
 * - day_minutes, half_day_minutes: the most lessons in a day, in a half-day
 * - day_span: the longest time between the first lesson and the end of the last
 * - first_start, last_end: minute of the day
 * - free_half_days: how many are kept free in a week, at least
 * - worked_half_days: how many have lessons in a week, at most
 */
export const LIMIT_KINDS = [
  'day_minutes',
  'half_day_minutes',
  'day_span',
  'first_start',
  'last_end',
  'free_half_days',
  'worked_half_days',
] as const

export type LimitKind = (typeof LIMIT_KINDS)[number]

/**
 * A value of the school, or the exception of one teacher or of one class. An
 * exception without a value lifts the one of the school.
 */
export default class LoadLimit extends UuidModel {
  @column()
  declare schoolYearId: string

  @column()
  declare audience: Audience

  @column()
  declare teacherId: string | null

  @column()
  declare groupId: string | null

  @column()
  declare kind: LimitKind

  @column()
  declare value: number | null

  @column()
  declare isRequired: boolean
}
