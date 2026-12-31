import { randomUUID } from 'node:crypto'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  ChangedMeanwhile,
  ReferenceNotFound,
  StructureNotFound,
} from '#exceptions/structure_exceptions'
import { NotDraft } from '#exceptions/timetable_exceptions'
import ConflictAgreement from '#models/conflict_agreement'
import DaySlot from '#models/day_slot'
import Lesson from '#models/lesson'
import LessonLink from '#models/lesson_link'
import Timetable from '#models/timetable'
import { bulkInsert } from '#services/bulk_insert'
import { today } from '#services/calendar'
import DayGrid from '#services/day_grid'
import { insertLink } from '#services/lesson_link_writer'
import { NO_PLACE, unplace } from '#services/lesson_place'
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

  /**
   * Whether the copies stay where they were on the grid, in their rooms. They do when it is not
   * said.
   */
  keepsPlaces?: boolean
}

const PEOPLE_LINKS = {
  lesson_teachers: ['teacher_id'],
  lesson_groups: ['group_id', 'school_year_id'],
}
const LINKS = { ...PEOPLE_LINKS, lesson_rooms: ['room_id'] }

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

  /**
   * The copy of a timetable that is over goes on until the end of the year.
   */
  async create(yearId: string, input: TimetableInput) {
    const { timetable } = await this.make(yearId, input)
    return timetable
  }

  /**
   * Also tells which lesson each copy comes from.
   */
  async make(
    yearId: string,
    { name, startsOn, endsOn, fromId, keepsPlaces = true }: TimetableInput
  ) {
    const { trx: client } = this
    const year = await lockOpenYear(yearId, client)
    const from = fromId
      ? await Timetable.query({ client }).where({ id: fromId, schoolYearId: yearId }).first()
      : null
    if (fromId && !from) throw new ReferenceNotFound()

    const model = from ?? year
    const lastDay = model.endsOn < today() ? year.endsOn : model.endsOn
    const dates = { startsOn: startsOn ?? model.startsOn, endsOn: endsOn ?? lastDay }
    checkInside(dates, year)
    const values = { schoolYearId: yearId, name, state: 'draft' as const, ...dates }
    const timetable = await Timetable.create(values, { client })
    const copies = from
      ? await this.copyLessons(from.id, timetable.id, keepsPlaces)
      : new Map<string, string>()
    return { timetable, copies }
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

  /**
   * Without the places, what was accepted about them no longer means anything. The type of room
   * that a lesson needs stays, and so do the links between the lessons.
   */
  private async copyLessons(fromId: string, timetableId: string, keepsPlaces: boolean) {
    const { trx: client } = this
    const lessons = await Lesson.query({ client }).where('timetableId', fromId).orderBy('id')
    const copies = new Map(lessons.map(({ id }) => [id, randomUUID()]))
    const rows = lessons.map((lesson) => {
      const { createdAt, updatedAt, ...values } = lesson.$attributes
      const place = keepsPlaces ? {} : NO_PLACE
      return { ...values, ...place, id: copies.get(lesson.id)!, timetableId, version: 1 }
    })
    await bulkInsert(Lesson, rows, client)
    const pairs = [...copies].map(([former, copy]) => ({ former, copy }))
    for (const [table, columns] of Object.entries(keepsPlaces ? LINKS : PEOPLE_LINKS)) {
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
    if (!keepsPlaces) return copies
    await this.copyAgreements(fromId, timetableId, copies)
    await this.unplaceOffGrid(lessons, copies)
    return copies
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

  private async copyAgreements(fromId: string, timetableId: string, copies: Map<string, string>) {
    const { trx: client } = this
    const agreements = await ConflictAgreement.query({ client }).where('timetableId', fromId)
    const rows = agreements.map((one) => {
      const pair = [copies.get(one.lessonId)!, copies.get(one.otherLessonId)!]
      const [lessonId, otherLessonId] = pair.toSorted()
      const { code, targetId, acceptedBy, acceptedAt } = one
      return { timetableId, code, targetId, lessonId, otherLessonId, acceptedBy, acceptedAt }
    })
    await ConflictAgreement.createMany(rows, { client })
  }

  /**
   * The hours of the days may have changed since the timetable was published.
   */
  private async unplaceOffGrid(lessons: Lesson[], copies: Map<string, string>) {
    const [first] = lessons
    if (!first) return
    const slots = await DaySlot.query({ client: this.trx }).where(
      'schoolYearId',
      first.schoolYearId
    )
    const grid = new DayGrid(slots)
    const lost = lessons.filter(({ weekday, startMinute, endMinute, slotCount }) => {
      if (weekday === null) return false
      const place = { weekday, startMinute: startMinute!, endMinute: endMinute! }
      return !grid.holds(place, slotCount)
    })
    await unplace(
      lost.map(({ id }) => copies.get(id)!),
      this.trx
    )
  }
}
