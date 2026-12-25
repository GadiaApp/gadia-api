import { column, hasMany, manyToMany } from '@adonisjs/lucid/orm'
import type { HasMany, ManyToMany } from '@adonisjs/lucid/types/relations'
import Level from '#models/level'
import Term from '#models/term'
import UuidModel from '#models/uuid_model'

/**
 * Way to divide a year, followed by some levels: terms for some of them,
 * semesters for the others
 */
export default class TermPlan extends UuidModel {
  @column()
  declare schoolYearId: string

  @column()
  declare name: string

  /**
   * Goes up at each change: a change made from a former version is refused
   */
  @column()
  declare version: number

  @hasMany(() => Term)
  declare terms: HasMany<typeof Term>

  @manyToMany(() => Level, { pivotTable: 'term_plan_levels' })
  declare levels: ManyToMany<typeof Level>
}
