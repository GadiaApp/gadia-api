import { randomUUID } from 'node:crypto'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  ChangedMeanwhile,
  ReferenceNotFound,
  StructureNotFound,
  TeacherRefused,
} from '#exceptions/structure_exceptions'
import Lesson, { type LessonWeeks } from '#models/lesson'
import Teaching from '#models/teaching'
import { bulkInsert } from '#services/bulk_insert'
import { NO_PLACE } from '#services/lesson_place'
import { lockRow } from '#services/structure_change'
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
}

interface LessonChange {
  version: number
  slotCount?: number
  countedMinutes?: number
  weeks?: LessonWeeks
  roomTypeId?: string | null

  /**
   * Null to follow the course again
   */
  teacherIds?: string[] | null
  groupIds?: string[] | null
  roomIds?: string[]
}

/**
 * Splits the courses into lessons, and changes the lessons of a draft.
 */
export default class LessonManager {
  constructor(private trx: TransactionClientContract) {}

  /**
   * Adds the same lessons to each course. PostgreSQL refuses a course of another
   * year: nothing is then added at all.
   */
  async split(timetableId: string, courseIds: string[], patterns: LessonPattern[]) {
    const { timetable } = await lockDraft(timetableId, this.trx)
    const { schoolYearId } = timetable
    const rows = courseIds.flatMap((courseId) =>
      patterns.flatMap(({ count, ...values }) =>
        Array.from({ length: count }, () => ({
          id: randomUUID(),
          timetableId,
          schoolYearId,
          courseId,
          ...values,
        }))
      )
    )
    await bulkInsert(Lesson, rows, this.trx)
    return rows.length
  }

  /**
   * A placed lesson whose length changes has to be placed again. Tells whether
   * this happened.
   */
  async change(id: string, input: LessonChange) {
    const { version, teacherIds, groupIds, roomIds, ...values } = input
    const lesson = await this.open(id)
    if (lesson.version !== version) throw new ChangedMeanwhile()
    const isLonger = values.slotCount !== undefined && values.slotCount !== lesson.slotCount
    const isUnplaced = isLonger && lesson.weekday !== null
    lesson.merge({ ...values, ...(isUnplaced ? NO_PLACE : {}), version: version + 1 })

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
