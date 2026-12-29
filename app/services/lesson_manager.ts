import { randomUUID } from 'node:crypto'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  ChangedMeanwhile,
  ReferenceNotFound,
  StructureNotFound,
  TeacherRefused,
} from '#exceptions/structure_exceptions'
import { LessonLocked, NotPlaced, TooManyLessons } from '#exceptions/timetable_exceptions'
import Course from '#models/course'
import Lesson, { type LessonWeeks } from '#models/lesson'
import Teaching from '#models/teaching'
import type Timetable from '#models/timetable'
import { bulkInsert } from '#services/bulk_insert'
import { activeOn } from '#services/calendar'
import { dropAgreements } from '#services/conflict_agreements'
import { MOST_LESSONS } from '#services/lesson_limit'
import { NO_PLACE } from '#services/lesson_place'
import { shareLessons } from '#services/shared_hours'
import { lockRow } from '#services/structure_change'
import { weeklyMinutesOf } from '#services/timetable_directory'
import { lockDraft } from '#services/timetable_manager'

export interface LessonPattern {
  /**
   * How many lessons alike each course receives
   */
  count: number
  slotCount: number
  countedMinutes: number
  weeks: LessonWeeks
  roomTypeId?: string | null
  canCrossRecess?: boolean
  needsRoom?: boolean
  isRoomPending?: boolean
}

interface LessonChange {
  version: number
  slotCount?: number
  countedMinutes?: number
  weeks?: LessonWeeks
  isLocked?: boolean
  roomTypeId?: string | null
  canCrossRecess?: boolean
  needsRoom?: boolean
  isRoomPending?: boolean

  /**
   * Null to follow the course again
   */
  teacherIds?: string[] | null
  groupIds?: string[] | null
  roomIds?: string[]
}

/**
 * Keeps the week of a placed lesson that becomes one every other week.
 */
function chooseWeek({ weeks, placedWeek }: Lesson, next = weeks) {
  if (next !== 'either') return null
  return weeks === 'a' || weeks === 'b' ? weeks : placedWeek
}

/**
 * Asking for a type of room is asking for a room, and the other way round.
 */
function chooseRoom({
  roomTypeId,
  needsRoom,
  isRoomPending,
}: Pick<LessonChange, 'roomTypeId' | 'needsRoom' | 'isRoomPending'>) {
  if (roomTypeId || isRoomPending)
    return { ...(roomTypeId !== undefined && { roomTypeId }), needsRoom: true }
  if (needsRoom === false) return { roomTypeId: null, needsRoom, isRoomPending: false }
  return {
    ...(roomTypeId !== undefined && { roomTypeId }),
    ...(needsRoom !== undefined && { needsRoom }),
  }
}

/**
 * Splits the courses into lessons, and changes the lessons of a draft.
 */
export default class LessonManager {
  constructor(private trx: TransactionClientContract) {}

  /**
   * Adds the same lessons to each course. PostgreSQL refuses a course of another
   * year: nothing is then added at all. "isReplacing" takes away the lessons
   * that these courses had.
   */
  async split(
    timetableId: string,
    courseIds: string[],
    patterns: LessonPattern[],
    isReplacing = false
  ) {
    const { timetable } = await lockDraft(timetableId, this.trx)
    if (isReplacing) await this.clear(timetableId, courseIds)
    const { schoolYearId } = timetable
    const rows = courseIds.flatMap((courseId) =>
      patterns.flatMap(({ count, ...values }) =>
        Array.from({ length: count }, () => {
          const id = randomUUID()
          const room = chooseRoom(values)
          return { id, originId: id, timetableId, schoolYearId, courseId, ...values, ...room }
        })
      )
    )
    const [{ total }] = await this.trx
      .from('lessons')
      .where('timetable_id', timetableId)
      .count('* as total')
    if (Number(total) + rows.length > MOST_LESSONS) throw new TooManyLessons()
    await bulkInsert(Lesson, rows, this.trx)
    await this.shareHours(timetable, courseIds, rows)
    return rows.length
  }

  /**
   * Gives one teacher to each new lesson of the courses whose teachers share the hours.
   */
  private async shareHours(
    timetable: Timetable,
    courseIds: string[],
    rows: (Pick<Lesson, 'id' | 'countedMinutes' | 'weeks'> & { courseId: string })[]
  ) {
    const { id: timetableId, startsOn } = timetable
    const courses = await Course.query({ client: this.trx })
      .whereIn('id', courseIds)
      .where('sharesHours', true)
      .preload('teachings', (teaching) => activeOn(teaching, startsOn).orderBy('id'))
    const added = new Set(rows.map(({ id }) => id))
    for (const { id: courseId, weeklyMinutes, teachings } of courses) {
      if (teachings.length < 2) continue
      const lessons = await Lesson.query({ client: this.trx })
        .where({ timetableId, courseId })
        .preload('teachers')
      const given = new Map<string, number>()
      for (const lesson of lessons.filter(({ hasOwnTeachers }) => hasOwnTeachers))
        for (const { id } of lesson.teachers)
          given.set(id, (given.get(id) ?? 0) + weeklyMinutesOf(lesson))
      const total = lessons.reduce((sum, lesson) => sum + weeklyMinutesOf(lesson), 0)
      const chosen = shareLessons(
        lessons
          .filter(({ id }) => added.has(id))
          .map((lesson) => ({ id: lesson.id, minutes: weeklyMinutesOf(lesson) })),
        teachings,
        weeklyMinutes ?? total,
        given
      )
      const links = [...chosen].map(([lessonId, teacherId]) => ({
        lesson_id: lessonId,
        teacher_id: teacherId,
      }))
      await this.trx.table('lesson_teachers').multiInsert(links)
      await Lesson.query({ client: this.trx })
        .whereIn('id', [...chosen.keys()])
        .update({ hasOwnTeachers: true })
    }
  }

  /**
   * A placed lesson whose length changes has to be placed again, and so has one
   * that leaves "every week" without a week chosen. Tells whether this happened.
   */
  async change(id: string, input: LessonChange) {
    const { version, teacherIds, groupIds, roomIds, ...values } = input
    const lesson = await this.open(id)
    if (lesson.version !== version) throw new ChangedMeanwhile()
    const isPlaced = lesson.weekday !== null
    const isLonger = values.slotCount !== undefined && values.slotCount !== lesson.slotCount
    const isLost = values.weeks === 'either' && lesson.weeks === 'all'
    const isUnplaced = isPlaced && (isLonger || isLost)
    if (values.isLocked && (!isPlaced || isUnplaced)) throw new NotPlaced()
    if (isUnplaced && lesson.isLocked && values.isLocked !== false) throw new LessonLocked()
    await dropAgreements([id], this.trx)
    if (isPlaced) lesson.placedWeek = chooseWeek(lesson, values.weeks)
    lesson.merge({
      ...values,
      ...chooseRoom(values),
      ...(isUnplaced ? NO_PLACE : {}),
      version: version + 1,
    })

    if (teacherIds !== undefined) {
      await this.checkTeachers(lesson.courseId, teacherIds ?? [])
      lesson.hasOwnTeachers = teacherIds !== null
      await lesson.related('teachers').sync(teacherIds ?? [], true, this.trx)
    }
    if (groupIds !== undefined) {
      const year = { school_year_id: lesson.schoolYearId }
      const links = (groupIds ?? []).map((groupId) => [groupId, year])
      lesson.hasOwnGroups = groupIds !== null
      await lesson.related('groups').sync(Object.fromEntries(links), true, this.trx)
    }
    if (roomIds) await lesson.related('rooms').sync(roomIds, true, this.trx)
    await lesson.save()
    return { timetableId: lesson.timetableId, isUnplaced }
  }

  async remove(timetableId: string, ids: string[]) {
    await lockDraft(timetableId, this.trx)
    const lessons = () =>
      Lesson.query({ client: this.trx }).where({ timetableId }).whereIn('id', ids)
    const found = await lessons()
    if (found.length < ids.length) throw new ReferenceNotFound()
    await lessons().delete()
  }

  /**
   * A locked lesson is never lost in the crowd: somebody unlocks it first.
   */
  private async clear(timetableId: string, courseIds: string[]) {
    const lessons = () =>
      Lesson.query({ client: this.trx }).where({ timetableId }).whereIn('courseId', courseIds)
    if (await lessons().where('isLocked', true).first()) throw new LessonLocked()
    await lessons().delete()
  }

  private async open(id: string) {
    const found = await Lesson.find(id, { client: this.trx })
    if (!found) throw new StructureNotFound()
    await lockDraft(found.timetableId, this.trx)
    return lockRow(Lesson, id, this.trx)
  }

  /**
   * A lesson never opens pupils to somebody: its teachers already have the
   * course.
   */
  private async checkTeachers(courseId: string, teacherIds: string[]) {
    const teachings = await Teaching.query({ client: this.trx })
      .where({ courseId })
      .whereIn('teacherId', teacherIds)
    const known = new Set(teachings.map(({ teacherId }) => teacherId))
    if (teacherIds.some((id) => !known.has(id))) throw new TeacherRefused()
  }
}
