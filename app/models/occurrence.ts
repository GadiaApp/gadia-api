import type { DateTime } from 'luxon'
import { belongsTo, column, manyToMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, ManyToMany } from '@adonisjs/lucid/types/relations'
import Course from '#models/course'
import { dayColumn } from '#models/day_column'
import Group from '#models/group'
import Person from '#models/person'
import Room from '#models/room'
import Subject from '#models/subject'
import UuidModel from '#models/uuid_model'

/**
 * A lesson on a given day. It follows its timetable until somebody changes a
 * part of it: this part is then kept.
 */
export default class Occurrence extends UuidModel {
  @column()
  declare schoolYearId: string

  @column()
  declare timetableId: string

  @column()
  declare lessonId: string

  /**
   * Stays the same when a new version of the timetable is published
   */
  @column()
  declare originId: string

  @column()
  declare courseId: string

  /**
   * Stays the same when the course changes, once the lesson has begun
   */
  @column()
  declare subjectId: string

  @column()
  declare countedMinutes: number

  @dayColumn()
  declare plannedOn: string

  @column()
  declare plannedStartMinute: number

  @column()
  declare plannedEndMinute: number

  @dayColumn()
  declare heldOn: string

  @column()
  declare startMinute: number

  @column()
  declare endMinute: number

  @column()
  declare isCancelled: boolean

  @column()
  declare isMoved: boolean

  @column()
  declare hasOwnTeachers: boolean

  @column()
  declare hasOwnGroups: boolean

  @column()
  declare hasOwnRooms: boolean

  @column()
  declare changedBy: string | null

  @column.dateTime()
  declare changedAt: DateTime | null

  @column()
  declare version: number

  /**
   * When the families see the last change. Null for at once.
   */
  @column.dateTime()
  declare shownAt: DateTime | null

  /**
   * The outing that cancelled the lesson
   */
  @column()
  declare groupAbsenceId: string | null

  @belongsTo(() => Person, { foreignKey: 'changedBy' })
  declare author: BelongsTo<typeof Person>

  @belongsTo(() => Course)
  declare course: BelongsTo<typeof Course>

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
