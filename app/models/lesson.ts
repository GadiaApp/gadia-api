import { randomUUID } from 'node:crypto'
import { beforeCreate, belongsTo, manyToMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, ManyToMany } from '@adonisjs/lucid/types/relations'
import { LessonSchema } from '#database/schema'
import Course from '#models/course'
import Group from '#models/group'
import Person from '#models/person'
import Room from '#models/room'
import RoomType from '#models/room_type'
import Timetable from '#models/timetable'
import type { WeekLetter } from '#models/week_kind'

/**
 * "either" is every other week, whichever suits best
 */
export const LESSON_WEEKS = ['all', 'a', 'b', 'either'] as const

export type LessonWeeks = (typeof LESSON_WEEKS)[number]

/**
 * Part of a course in a typical week. Its teachers and its groups are those of
 * the course, unless it has its own.
 */
export default class Lesson extends LessonSchema {
  declare weeks: LessonWeeks

  /**
   * Empty, like the hours, until the lesson is placed
   */
  declare weekday: number | null

  /**
   * Week chosen for a lesson every other week, once it is placed
   */
  declare placedWeek: WeekLetter | null

  /**
   * It never moves, by hand or by a calculation, until it is unlocked
   */
  declare isLocked: boolean

  /**
   * Without any teacher in the list, the lesson has none on purpose
   */
  declare hasOwnTeachers: boolean

  /**
   * First lesson that this one was copied from, or itself
   */
  declare originId: string

  @beforeCreate()
  static assignOrigin(lesson: Lesson) {
    lesson.id ??= randomUUID()
    lesson.originId ??= lesson.id
  }

  @belongsTo(() => Timetable)
  declare timetable: BelongsTo<typeof Timetable>

  @belongsTo(() => Course)
  declare course: BelongsTo<typeof Course>

  @manyToMany(() => Person, {
    pivotTable: 'lesson_teachers',
    pivotRelatedForeignKey: 'teacher_id',
  })
  declare teachers: ManyToMany<typeof Person>

  @manyToMany(() => Group, { pivotTable: 'lesson_groups' })
  declare groups: ManyToMany<typeof Group>

  /**
   * Any room of this type suits the lesson
   */
  @belongsTo(() => RoomType)
  declare roomType: BelongsTo<typeof RoomType>

  @manyToMany(() => Room, { pivotTable: 'lesson_rooms' })
  declare rooms: ManyToMany<typeof Room>
}
