import { randomUUID } from 'node:crypto'
import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Lesson from '#models/lesson'
import Timetable from '#models/timetable'
import { bulkInsert } from '#services/bulk_insert'
import type { ItemValues, PlanItem } from '#services/import/plan_types'
import type { WriteContext } from '#services/import/write_context'
import TimetableManager from '#services/timetable_manager'

const ROWS_PER_QUERY = 500

/**
 * The lessons of the files, in a draft of their own: the published timetable
 * stays as it is. Returns this draft, or null when the files have no lesson.
 */
export async function writeTimetable(context: WriteContext): Promise<string | null> {
  const { trx, year, rights } = context
  const [timetable] = context.pick('timetable', 'add')
  if (!timetable) return null
  const name = await findFreeName(year.id, rights.day, trx)
  const { id: timetableId } = await new TimetableManager(trx).create(year.id, { name })

  const lessons = context
    .pick('lesson', 'add')
    .map((item: PlanItem) => ({ id: randomUUID(), values: item.values }))
  const rows = lessons.map(({ id, values }) => ({
    id,
    originId: id,
    timetableId,
    schoolYearId: year.id,
    courseId: context.idOf(values.courseRef),
    ...hoursOf(values),
  }))
  await bulkInsert(Lesson, rows, trx)

  const teachers = lessons.flatMap(({ id, values }) =>
    values.hasOwnTeachers
      ? values.teachers!.map(({ ref }) => ({ lesson_id: id, teacher_id: context.idOf(ref) }))
      : []
  )
  const rooms = lessons.flatMap(({ id, values }) =>
    values.rooms!.map(({ ref }) => ({ lesson_id: id, room_id: context.idOf(ref) }))
  )
  await insertRows('lesson_teachers', teachers, trx)
  await insertRows('lesson_rooms', rooms, trx)
  return timetableId
}

const hoursOf = (values: ItemValues) => ({
  weeks: values.weeks!,
  weekday: values.weekday!,
  startMinute: values.startMinute!,
  endMinute: values.endMinute!,
  slotCount: values.slotCount!,
  countedMinutes: values.countedMinutes!,
  hasOwnTeachers: values.hasOwnTeachers!,
})

async function insertRows(
  table: string,
  rows: Record<string, string>[],
  trx: TransactionClientContract
) {
  for (let start = 0; start < rows.length; start += ROWS_PER_QUERY) {
    await trx.table(table).multiInsert(rows.slice(start, start + ROWS_PER_QUERY))
  }
}

/**
 * "Import du 01/10/2026", then "Import du 01/10/2026 (2)"
 */
async function findFreeName(yearId: string, day: string, client: TransactionClientContract) {
  const timetables = await Timetable.query({ client }).where('schoolYearId', yearId)
  const taken = new Set(timetables.map(({ name }) => name.toLowerCase()))
  const name = `Import du ${DateTime.fromISO(day).toFormat('dd/MM/yyyy')}`
  let free = name
  for (let count = 2; taken.has(free.toLowerCase()); count++) free = `${name} (${count})`
  return free
}
