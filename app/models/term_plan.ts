import { hasMany, manyToMany } from '@adonisjs/lucid/orm'
import type { HasMany, ManyToMany } from '@adonisjs/lucid/types/relations'
import { TermPlanSchema } from '#database/schema'
import Level from '#models/level'
import Term from '#models/term'

/**
 * Way to divide a year, followed by some levels: terms for some of them,
 * semesters for the others
 */
export default class TermPlan extends TermPlanSchema {
  /**
   * Goes up at each change: a change made from a former version is refused
   */
  declare version: number

  @hasMany(() => Term)
  declare terms: HasMany<typeof Term>

  @manyToMany(() => Level, { pivotTable: 'term_plan_levels' })
  declare levels: ManyToMany<typeof Level>
}
