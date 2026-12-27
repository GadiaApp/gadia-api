import { column } from '@adonisjs/lucid/orm'
import type { WeekLetter } from '#models/week_kind'
import UuidModel from '#models/uuid_model'

export const RULE_WEEKS = ['all', 'a', 'b'] as const

/**
 * Hours when a teacher, a group or a room has no lesson. Without "isRequired",
 * they are only better left free.
 */
export default class Unavailability extends UuidModel {
  static table = 'unavailabilities'

  @column()
  declare schoolYearId: string

  @column()
  declare teacherId: string | null

  @column()
  declare groupId: string | null

  @column()
  declare roomId: string | null

  @column()
  declare weekday: number

  @column()
  declare startMinute: number

  @column()
  declare endMinute: number

  @column()
  declare weeks: 'all' | WeekLetter

  @column()
  declare isRequired: boolean
}
