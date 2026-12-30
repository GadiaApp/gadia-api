import type { DateTime } from 'luxon'
import { belongsTo, manyToMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, ManyToMany } from '@adonisjs/lucid/types/relations'
import { OccurrenceSchema } from '#database/schema'
import Course from '#models/course'
import Group from '#models/group'
import Lesson from '#models/lesson'
import Person from '#models/person'
import Room from '#models/room'
import Subject from '#models/subject'

/**
 * A lesson on a given day. It follows its timetable until somebody changes a
 * part of it: this part is then kept.
 */
export default class Occurrence extends OccurrenceSchema {
  /**
   * Stays the same when a new version of the timetable is published
   */
  declare originId: string

  /**
   * Stays the same when the course changes, once the lesson has begun
   */
  declare subjectId: string

  /**
   * When the families see the last change. Null for at once.
   */
  declare shownAt: DateTime | null

  /**
   * The outing that cancelled the lesson
   */
  declare groupAbsenceId: string | null

  @belongsTo(() => Person, { foreignKey: 'changedBy' })
  declare author: BelongsTo<typeof Person>

  @belongsTo(() => Course)
  declare course: BelongsTo<typeof Course>

  /**
   * The one of the typical week. An extra lesson has none.
   */
  @belongsTo(() => Lesson)
  declare lesson: BelongsTo<typeof Lesson>

  @belongsTo(() => Subject)
  declare subject: BelongsTo<typeof Subject>

  @manyToMany(() => Person, {
    pivotTable: 'occurrence_teachers',
    pivotRelatedForeignKey: 'teacher_id',
  })
  declare teachers: ManyToMany<typeof Person>

  /**
   * Those who should have given the lesson
   */
  @manyToMany(() => Person, {
    pivotTable: 'occurrence_replaced_teachers',
    pivotRelatedForeignKey: 'teacher_id',
  })
  declare replacedTeachers: ManyToMany<typeof Person>

  @manyToMany(() => Group, { pivotTable: 'occurrence_groups' })
  declare groups: ManyToMany<typeof Group>

  @manyToMany(() => Room, { pivotTable: 'occurrence_rooms' })
  declare rooms: ManyToMany<typeof Room>
}
