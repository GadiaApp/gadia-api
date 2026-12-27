import { belongsTo, hasMany, manyToMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, HasMany, ManyToMany } from '@adonisjs/lucid/types/relations'
import { CourseSchema } from '#database/schema'
import Group from '#models/group'
import Person from '#models/person'
import SchoolYear from '#models/school_year'
import Subject from '#models/subject'
import Teaching from '#models/teaching'

/**
 * A subject taught to one or several classes and groups during a year. It
 * exists before anybody is chosen to teach it.
 */
export default class Course extends CourseSchema {
  /**
   * Goes up at each change: a change made from a former version is refused
   */
  declare version: number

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
