import { column } from '@adonisjs/lucid/orm'
import UuidModel from '#models/uuid_model'

/**
 * Part of a school day where a lesson can take place. Monday is the weekday 1,
 * and the hours are minutes since midnight.
 */
export default class DaySlot extends UuidModel {
  @column()
  declare schoolYearId: string

  @column()
  declare weekday: number

  @column()
  declare startMinute: number

  @column()
  declare endMinute: number

  /**
   * What the slot is worth in the hours of a course: often 60 for 55 minutes
   */
  @column()
  declare countedMinutes: number

  /**
   * No lesson goes across this break
   */
  @column()
  declare hasBreakAfter: boolean
}
