import { column, hasMany } from '@adonisjs/lucid/orm'
import type { HasMany } from '@adonisjs/lucid/types/relations'
import ClosedPeriod from '#models/closed_period'
import { dayColumn } from '#models/day_column'
import TermPlan from '#models/term_plan'
import UuidModel from '#models/uuid_model'

/**
 * The current year is the one that contains the current day.
 */
export default class SchoolYear extends UuidModel {
  @column()
  declare name: string

  @dayColumn()
  declare startsOn: string

  @dayColumn()
  declare endsOn: string

  /**
   * Goes up each time the slots of the days change
   */
  @column()
  declare slotsVersion: number

  /**
   * Goes up each time the weeks A and B change
   */
  @column()
  declare weeksVersion: number

  /**
   * Goes up each time a constraint of the timetable changes
   */
  @column()
  declare rulesVersion: number

  @hasMany(() => TermPlan)
  declare termPlans: HasMany<typeof TermPlan>

  @hasMany(() => ClosedPeriod)
  declare closures: HasMany<typeof ClosedPeriod>
}
