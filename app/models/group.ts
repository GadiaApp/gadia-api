import { belongsTo, column, hasMany, manyToMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, HasMany, ManyToMany } from '@adonisjs/lucid/types/relations'
import Course from '#models/course'
import Enrolment from '#models/enrolment'
import HeadTeacher from '#models/head_teacher'
import Level from '#models/level'
import SchoolYear from '#models/school_year'
import UuidModel from '#models/uuid_model'

export type GroupKind = 'class' | 'group'

/**
 * A class, or a group that can mix pupils of several classes.
 */
export default class Group extends UuidModel {
  @column()
  declare schoolYearId: string

  @column()
  declare kind: GroupKind

  @column()
  declare name: string

  @column()
  declare levelId: string | null

  @belongsTo(() => SchoolYear)
  declare schoolYear: BelongsTo<typeof SchoolYear>

  @belongsTo(() => Level)
  declare level: BelongsTo<typeof Level>

  @hasMany(() => HeadTeacher)
  declare headTeachers: HasMany<typeof HeadTeacher>

  @hasMany(() => Enrolment)
  declare enrolments: HasMany<typeof Enrolment>

  @manyToMany(() => Course, { pivotTable: 'course_groups' })
  declare courses: ManyToMany<typeof Course>
}
