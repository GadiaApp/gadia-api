import { randomUUID } from 'node:crypto'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  ChangedMeanwhile,
  ReferenceNotFound,
  StructureNotFound,
} from '#exceptions/structure_exceptions'
import { NotDraft } from '#exceptions/timetable_exceptions'
import Lesson from '#models/lesson'
import LessonLink from '#models/lesson_link'
import Timetable from '#models/timetable'
import { bulkInsert } from '#services/bulk_insert'
import { insertLink } from '#services/lesson_link_writer'
import { checkInside, lockOpenYear } from '#services/school_calendar'
import { lockRow } from '#services/structure_change'

interface TimetableInput {
  name: string
  startsOn?: string
  endsOn?: string

  /**
   * Timetable of the same year whose lessons are copied
   */
  fromId?: string
}

const LINKS = {
  lesson_teachers: ['teacher_id'],
  lesson_groups: ['group_id', 'school_year_id'],
  lesson_rooms: ['room_id'],
}

/**
 * Locks a draft, after its year: the changes of a year follow each other.
 */
export async function lockDraft(id: string, trx: TransactionClientContract) {
  const found = await Timetable.find(id, { client: trx })
  if (!found) throw new StructureNotFound()
  const year = await lockOpenYear(found.schoolYearId, trx)
  const timetable = await lockRow(Timetable, id, trx)
  if (timetable.state !== 'draft') throw new NotDraft()
  return { timetable, year }
}

/**
 * Creates, copies, changes and removes the drafts of a year that is not over.
 */
export default class TimetableManager {
  constructor(private trx: TransactionClientContract) {}

  async create(yearId: string, { name, startsOn, endsOn, fromId }: TimetableInput) {
    const { trx: client } = this
    const year = await lockOpenYear(yearId, client)
    const from = fromId
      ? await Timetable.query({ client }).where({ id: fromId, schoolYearId: yearId }).first()
      : null
    if (fromId && !from) throw new ReferenceNotFound()

    const model = from ?? year
    const dates = { startsOn: startsOn ?? model.startsOn, endsOn: endsOn ?? model.endsOn }
    checkInside(dates, year)
    const values = { schoolYearId: yearId, name, state: 'draft' as const, ...dates }
    const timetable = await Timetable.create(values, { client })
    if (from) await this.copyLessons(from.id, timetable.id)
    return timetable
  }

  async change(
    id: string,
    { version, ...values }: { version: number; name?: string; startsOn?: string; endsOn?: string }
  ) {
    const { timetable, year } = await lockDraft(id, this.trx)
    if (timetable.version !== version) throw new ChangedMeanwhile()
    timetable.merge({ ...values, version: version + 1 })
    checkInside(timetable, year)
    await timetable.save()
  }

  /**
   * Its lessons leave with it.
   */
  async remove(id: string) {
    const { timetable } = await lockDraft(id, this.trx)
    await timetable.delete()
  }

  private async copyLessons(fromId: string, timetableId: string) {
    const { trx: client } = this
    const lessons = await Lesson.query({ client }).where('timetableId', fromId).orderBy('id')
    const copies = new Map(lessons.map(({ id }) => [id, randomUUID()]))
    const rows = lessons.map((lesson) => {
      const { createdAt, updatedAt, ...values } = lesson.$attributes
      return { ...values, id: copies.get(lesson.id)!, timetableId, version: 1 }
    })
    await bulkInsert(Lesson, rows, client)
    const pairs = [...copies].map(([former, copy]) => ({ former, copy }))
    for (const [table, columns] of Object.entries(LINKS)) {
      const names = columns.join(', ')
      await client.rawQuery(
        `insert into ${table} (lesson_id, ${names})
         select pairs.copy, ${names} from ${table}
         join jsonb_to_recordset(?::jsonb) as pairs(former uuid, copy uuid)
           on pairs.former = ${table}.lesson_id`,
        [JSON.stringify(pairs)]
      )
    }
    await this.copyLessonLinks(fromId, timetableId, copies)
  }

  private async copyLessonLinks(fromId: string, timetableId: string, copies: Map<string, string>) {
    const { trx: client } = this
    const links = await LessonLink.query({ client })
      .where('timetableId', fromId)
      .preload('lessons', (lessons) => lessons.orderBy('pivot_rank'))
    for (const { kind, isRequired, lessons } of links) {
      const lessonIds = lessons.map(({ id }) => copies.get(id)!)
      await insertLink(timetableId, { kind, isRequired, lessonIds }, client)
    }
  }
}
