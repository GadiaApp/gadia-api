import { belongsTo, column, hasMany, manyToMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, HasMany, ManyToMany } from '@adonisjs/lucid/types/relations'
import Group from '#models/group'
import Person from '#models/person'
import SchoolYear from '#models/school_year'
import Subject from '#models/subject'
import Teaching from '#models/teaching'
import UuidModel from '#models/uuid_model'

/**
 * A subject taught to one or several classes and groups during a year. It
 * exists before anybody is chosen to teach it.
 */
export default class Course extends UuidModel {
  @column()
  declare schoolYearId: string

  @column()
  declare subjectId: string

  @column()
  declare weeklyMinutes: number | null

  /**
   * Goes up at each change: a change made from a former version is refused
   */
  @column()
  declare version: number

  @column()
  declare changedBy: string | null

  @belongsTo(() => Person, { foreignKey: 'changedBy' })
  declare author: BelongsTo<typeof Person>

  @belongsTo(() => SchoolYear)
  declare schoolYear: BelongsTo<typeof SchoolYear>

  @belongsTo(() => Subject)
  declare subject: BelongsTo<typeof Subject>

  @manyToMany(() => Group, { pivotTable: 'course_groups' })
  declare groups: ManyToMany<typeof Group>

  @hasMany(() => Teaching)
  declare teachings: HasMany<typeof Teaching>
}
