import { randomUUID } from 'node:crypto'
import type { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { schoolTime } from '#services/calendar'
import { whenShown } from '#services/disconnection'
import { holdBack, showWholeYear } from '#services/occurrences/hold_back'
import { findAllOut } from '#services/occurrences/outings'
import type {
  OccurrencePlan,
  PlannedOccurrence,
  StoredOccurrence,
} from '#services/occurrences/plan'

const ROWS_PER_QUERY = 500

const LINKS = [
  { table: 'occurrence_teachers', column: 'teacher_id', name: 'teacherIds' },
  { table: 'occurrence_replaced_teachers', column: 'teacher_id', name: 'replacedTeacherIds' },
  { table: 'occurrence_groups', column: 'group_id', name: 'groupIds' },
  { table: 'occurrence_rooms', column: 'room_id', name: 'roomIds' },
] as const

type Row = PlannedOccurrence & { id: string; version: number }

const describeRow = (
  one: Row,
  { schoolYearId, now, shownAt }: { schoolYearId: string; now: Date; shownAt: DateTime | null }
) => ({
  id: one.id,
  school_year_id: schoolYearId,
  timetable_id: one.timetableId,
  lesson_id: one.lessonId,
  origin_id: one.originId,
  course_id: one.courseId,
  subject_id: one.subjectId,
  counted_minutes: one.countedMinutes,
  planned_on: one.plannedOn,
  planned_start_minute: one.plannedStartMinute,
  planned_end_minute: one.plannedEndMinute,
  held_on: one.heldOn,
  start_minute: one.startMinute,
  end_minute: one.endMinute,
  is_cancelled: one.isCancelled,
  is_moved: one.isMoved,
  has_own_teachers: one.hasOwnTeachers,
  has_own_groups: one.hasOwnGroups,
  has_own_rooms: one.hasOwnRooms,
  is_room_pending: one.isRoomPending,
  replaced_by_id: one.replacedById,
  version: one.version,
  shown_at: shownAt?.toJSDate() ?? null,
  created_at: now,
  updated_at: now,
})

const KEPT = new Set(['id', 'school_year_id', 'origin_id', 'planned_on', 'created_at'])

function* inParts<Item>(items: Item[]) {
  for (let start = 0; start < items.length; start += ROWS_PER_QUERY)
    yield items.slice(start, start + ROWS_PER_QUERY)
}

/**
 * Writes the difference between the timetables and the real lessons. The links
 * are written in the order of what they refer to: two writers that lock the same
 * people then wait for each other. In the evening, the families see all of it the
 * next morning, unless somebody says that it is urgent.
 */
export async function writePlan(
  { created, updated, removed, lost }: Omit<OccurrencePlan, 'upcoming'>,
  schoolYearId: string,
  trx: TransactionClientContract,
  isUrgent = false
) {
  const now = new Date()
  const shownAt = whenShown(isUrgent)
  const seen = [...removed, ...updated].map(({ id }) => id)
  await holdBack(seen, shownAt, trx)
  const freed = await freeReplaced({ updated, lost }, shownAt, trx)
  const erase = (table: string, column: string, rows: StoredOccurrence[]) =>
    trx
      .from(table)
      .whereIn(
        column,
        rows.map(({ id }) => id)
      )
      .delete()
  for (const part of inParts(removed)) await erase('occurrences', 'id', part)

  const fresh = created.map((one): Row => ({ ...one, id: randomUUID(), version: 1 }))
  const next = updated.map((one): Row => ({ ...one, version: one.version + 1 }))
  for (const part of inParts([...fresh, ...next])) {
    const rows = part.map((one) => describeRow(one, { schoolYearId, now, shownAt }))
    const columns = Object.keys(rows[0]).filter((column) => !KEPT.has(column))
    await trx.knexQuery().table('occurrences').insert(rows).onConflict('id').merge(columns)
  }
  for (const { table, column, name } of LINKS) {
    for (const part of inParts(updated)) await erase(table, 'occurrence_id', part)
    const year = table === 'occurrence_groups' ? { school_year_id: schoolYearId } : {}
    const rows = [...fresh, ...updated]
      .flatMap((one) => one[name].map((id) => ({ occurrenceId: one.id, id })))
      .sort((first, second) => (first.id < second.id ? -1 : Number(first.id > second.id)))
      .map(({ occurrenceId, id }) => ({ occurrence_id: occurrenceId, [column]: id, ...year }))
    for (const part of inParts(rows)) await trx.table(table).multiInsert(part)
  }
  await followOutings(
    [...freed, ...[...fresh, ...next].map(({ id }) => id)],
    lost.map(({ id }) => id),
    trx
  )
  if (isUrgent) await showWholeYear(schoolYearId, trx)
}

/**
 * Same as "planOccurrences" for the lessons of other courses, that the plan does not hold: their
 * pupils were sent to a lesson that no longer takes place. It runs before this one is erased, and
 * returns those that come back.
 */
async function freeReplaced(
  { updated, lost }: Pick<OccurrencePlan, 'updated' | 'lost'>,
  shownAt: DateTime | null,
  trx: TransactionClientContract
) {
  const lostIds = lost.map(({ id }) => id)
  if (lostIds.length === 0) return []
  const known = [...lostIds, ...updated.map(({ id }) => id)]
  const { day, minute } = schoolTime()
  const rows = await trx
    .from('occurrences')
    .select('id')
    .whereRaw('replaced_by_id = any(?)', [lostIds])
    .whereRaw('not id = any(?)', [known])
    .whereRaw('(held_on, start_minute) > (?, ?)', [day, minute])
  const ids: string[] = rows.map(({ id }) => id)
  await holdBack(ids, shownAt, trx)
  await trx
    .from('occurrences')
    .whereRaw('id = any(?)', [ids])
    .update({
      is_cancelled: false,
      replaced_by_id: null,
      shown_at: shownAt?.toJSDate() ?? null,
      version: trx.raw('version + 1'),
    })
  return ids
}

/**
 * A class that is out has no lesson either in the timetable that comes next. A
 * lesson that no longer takes place does not come back with the end of an outing.
 */
async function followOutings(written: string[], lost: string[], trx: TransactionClientContract) {
  await trx
    .from('occurrences')
    .whereNotNull('group_absence_id')
    .where((left) =>
      left
        .whereRaw('id = any(?)', [lost])
        .orWhere((active) => active.whereRaw('id = any(?)', [written]).where('is_cancelled', false))
    )
    .update({ group_absence_id: null })
  if (written.length === 0) return
  const found = await findAllOut({ ids: written, now: schoolTime() }, trx)
  for (const absenceId of new Set(found.map((one) => one.absenceId))) {
    const lessons = found.filter((one) => one.absenceId === absenceId).map(({ id }) => id)
    await trx
      .from('occurrences')
      .whereIn('id', lessons)
      .update({ is_cancelled: true, group_absence_id: absenceId })
  }
}
