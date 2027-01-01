import { belongsTo, hasMany, manyToMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, HasMany, ManyToMany } from '@adonisjs/lucid/types/relations'
import { GroupSchema } from '#database/schema'
import Course from '#models/course'
import Enrolment from '#models/enrolment'
import HeadTeacher from '#models/head_teacher'
import Level from '#models/level'
import SchoolYear from '#models/school_year'
import Training from '#models/training'

export type GroupKind = 'class' | 'group'

/**
 * A class, or a group that can mix pupils of several classes.
 */
export default class Group extends GroupSchema {
  declare kind: GroupKind

  /**
   * How many pupils are expected, for a timetable calculated before they are
   * enrolled. It is not used once the group has pupils.
   */
  declare plannedSize: number | null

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

  /**
   * Of a class only. None when its level has none, or when nobody has said it yet.
   */
  @manyToMany(() => Training, { pivotTable: 'group_trainings' })
  declare trainings: ManyToMany<typeof Training>
}
