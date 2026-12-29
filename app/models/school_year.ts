import { hasMany } from '@adonisjs/lucid/orm'
import type { HasMany } from '@adonisjs/lucid/types/relations'
import { SchoolYearSchema } from '#database/schema'
import ClosedPeriod from '#models/closed_period'
import TermPlan from '#models/term_plan'

/**
 * When a lesson can start inside an hour of lesson: never, when it does not last whole hours, or
 * always.
 */
export const INSIDE_STARTS = ['never', 'uneven', 'always'] as const

export type InsideStarts = (typeof INSIDE_STARTS)[number]

/**
 * The current year is the one that contains the current day.
 */
export default class SchoolYear extends SchoolYearSchema {
  /**
   * Goes up each time the slots of the days change
   */
  declare slotsVersion: number

  /**
   * Goes up each time the weeks A and B change
   */
  declare weeksVersion: number

  /**
   * Goes up each time a constraint of the timetable changes
   */
  declare rulesVersion: number

  declare insideStarts: InsideStarts

  @hasMany(() => TermPlan)
  declare termPlans: HasMany<typeof TermPlan>

  @hasMany(() => ClosedPeriod)
  declare closures: HasMany<typeof ClosedPeriod>
}
