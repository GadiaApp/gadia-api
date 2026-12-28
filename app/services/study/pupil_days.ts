import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import { isExempted, isGroupOut } from '#services/absences/exempted'
import { groupBy } from '#services/group_by'
import type { Hours, PupilDay } from '#services/study/stay'

const ACTIVE = (table: string) =>
  `${table}.starts_on <= :day and (${table}.ends_on is null or ${table}.ends_on >= :day)`

/**
 * The lessons that a pupil usually has on a day, and those that they really have
 */
const LESSONS = `
  select distinct e.pupil_id as "pupilId", o.id,
    o.planned_on = :day as "isUsual", o.held_on = :day and not o.is_cancelled as "isActual",
    o.planned_start_minute as "plannedStart", o.planned_end_minute as "plannedEnd",
    o.start_minute as "startMinute", o.end_minute as "endMinute"
  from occurrences o
    join occurrence_groups og on og.occurrence_id = o.id
    join enrolments e on e.group_id = og.group_id and ${ACTIVE('e')}
  where (o.planned_on = :day or o.held_on = :day) and e.pupil_id = any(:pupils)
    and not ${isExempted('e.pupil_id')}
    and exists (select from course_groups cg join enrolments ce on ce.group_id = cg.group_id
      where cg.course_id = o.course_id and ce.pupil_id = e.pupil_id and ${ACTIVE('ce')})`

interface Row {
  pupilId: string
  isUsual: boolean
  isActual: boolean
  plannedStart: number
  plannedEnd: number
  startMinute: number
  endMinute: number
}

/**
 * Tells the lessons of each pupil on a day
 */
export async function readPupilDays(
  pupilIds: string[],
  day: string,
  client: QueryClientContract
): Promise<(pupilId: string) => PupilDay> {
  const { rows } = await client.rawQuery(LESSONS, { day, pupils: pupilIds } as any)
  const rowsOf = groupBy(rows as Row[], ({ pupilId }) => pupilId)
  return (pupilId) => ({
    usual: rowsOf(pupilId)
      .filter(({ isUsual }) => isUsual)
      .map(({ plannedStart, plannedEnd }) => ({
        startMinute: plannedStart,
        endMinute: plannedEnd,
      })),
    actual: rowsOf(pupilId)
      .filter(({ isActual }) => isActual)
      .map(({ startMinute, endMinute }) => ({ startMinute, endMinute })),
  })
}

const OUT = `
  select p.id from people p, (select cast(:day as date) as held_on,
    cast(:startMinute as integer) as start_minute, cast(:endMinute as integer) as end_minute) t
  where p.id = any(:pupils) and ${isGroupOut('p.id', 't')}`

/**
 * Lists those whose class or group is out during these hours
 */
export async function findPupilsOut(
  pupilIds: string[],
  day: string,
  { startMinute, endMinute }: Hours,
  client: QueryClientContract
): Promise<Set<string>> {
  const values = { day, startMinute, endMinute, pupils: pupilIds }
  const { rows } = await client.rawQuery(OUT, values as any)
  return new Set(rows.map(({ id }: { id: string }) => id))
}
