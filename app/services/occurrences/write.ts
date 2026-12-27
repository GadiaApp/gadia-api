import { randomUUID } from 'node:crypto'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { OccurrencePlan, StoredOccurrence } from '#services/occurrences/plan'

const ROWS_PER_QUERY = 500

const LINKS = [
  { table: 'occurrence_teachers', column: 'teacher_id', name: 'teacherIds' },
  { table: 'occurrence_groups', column: 'group_id', name: 'groupIds' },
  { table: 'occurrence_rooms', column: 'room_id', name: 'roomIds' },
] as const

const describeRow = (one: StoredOccurrence, schoolYearId: string, now: Date) => ({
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
 * people then wait for each other.
 */
export async function writePlan(
  { created, updated, removed }: Pick<OccurrencePlan, 'created' | 'updated' | 'removed'>,
  schoolYearId: string,
  trx: TransactionClientContract
) {
  const now = new Date()
  const erase = (table: string, column: string, rows: StoredOccurrence[]) =>
    trx
      .from(table)
      .whereIn(
        column,
        rows.map(({ id }) => id)
      )
      .delete()
  for (const part of inParts(removed)) await erase('occurrences', 'id', part)

  const fresh = created.map((one) => ({ ...one, id: randomUUID() }))
  for (const part of inParts([...fresh, ...updated])) {
    const rows = part.map((one) => describeRow(one, schoolYearId, now))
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
}
