import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'

const KEEP = `
  insert into former_occurrences (
    occurrence_id, school_year_id, subject_id, planned_on, planned_start_minute,
    planned_end_minute, held_on, start_minute, end_minute, is_cancelled, is_moved,
    has_own_teachers, has_own_rooms, is_extra, is_room_pending, title, teacher_ids, replaced_teacher_ids, group_ids, room_ids,
    shown_at)
  select o.id, o.school_year_id, o.subject_id, o.planned_on, o.planned_start_minute,
    o.planned_end_minute, o.held_on, o.start_minute, o.end_minute, o.is_cancelled, o.is_moved,
    o.has_own_teachers, o.has_own_rooms, o.is_extra, o.is_room_pending, o.title,
    array(select teacher_id from occurrence_teachers t where t.occurrence_id = o.id),
    array(select teacher_id from occurrence_replaced_teachers r where r.occurrence_id = o.id),
    array(select group_id from occurrence_groups g where g.occurrence_id = o.id),
    array(select room_id from occurrence_rooms r where r.occurrence_id = o.id),
    :shown
  from occurrences o
  where o.id = any(:ids) and (o.shown_at is null or o.shown_at <= :now)`

/**
 * Keeps what the families see of these lessons until a moment, or shows them at
 * once. It runs before the change. A lesson that already waits keeps its first
 * state: nobody has seen the ones in between.
 */
export async function holdBack(
  ids: string[],
  shownAt: DateTime | null,
  trx: TransactionClientContract
) {
  if (ids.length === 0) return
  const now = DateTime.now().toJSDate()
  await trx.from('former_occurrences').where('shown_at', '<=', now).delete()
  const waiting = () => trx.from('former_occurrences').whereRaw('occurrence_id = any(?)', [ids])
  if (!shownAt) {
    await waiting().delete()
    return
  }
  const shown = shownAt.toJSDate()
  await waiting().update({ shown_at: shown })
  await trx.rawQuery(KEEP, { ids, shown, now } as any)
}

const TOGETHER = `
  with days as (
    select held_on as day from occurrences where id = any(:ids)
    union select planned_on from occurrences where id = any(:ids)
  ), pupils as (
    select distinct e.pupil_id from occurrence_groups g join enrolments e on e.group_id = g.group_id
    where g.occurrence_id = any(:ids)
      and exists (select from days
        where e.starts_on <= day and (e.ends_on is null or e.ends_on >= day))
  )
  select o.id from occurrences o left join former_occurrences f on f.occurrence_id = o.id
  where o.shown_at > :now and not o.id = any(:ids)
    and (o.held_on in (select day from days) or o.planned_on in (select day from days)
      or f.held_on in (select day from days))
    and exists (select from occurrence_groups g join enrolments e on e.group_id = g.group_id
      join pupils p on p.pupil_id = e.pupil_id
      where g.occurrence_id = o.id
        and e.starts_on <= o.held_on and (e.ends_on is null or e.ends_on >= o.held_on))`

/**
 * After an urgent change, shows what the same pupils were waiting for on the same
 * days. Two changes can answer each other, as in an exchange: only one of them
 * would tell something wrong.
 */
export async function showWaiting(ids: string[], trx: TransactionClientContract) {
  const known = [...ids]
  const now = DateTime.now().toJSDate()
  for (;;) {
    const { rows } = await trx.rawQuery(TOGETHER, { ids: known, now } as any)
    if (rows.length === 0) break
    known.push(...rows.map(({ id }: { id: string }) => id))
  }
  const waiting = known.slice(ids.length)
  if (waiting.length === 0) return
  await trx.from('occurrences').whereRaw('id = any(?)', [waiting]).update({ shown_at: null })
  await trx.from('former_occurrences').whereRaw('occurrence_id = any(?)', [waiting]).delete()
}

/**
 * Shows at once everything that waits in a year, after an urgent publication.
 */
export async function showWholeYear(schoolYearId: string, trx: TransactionClientContract) {
  const now = DateTime.now().toJSDate()
  const ofYear = (table: string) => trx.from(table).where('school_year_id', schoolYearId)
  await ofYear('former_occurrences').delete()
  await ofYear('group_absences').whereNotNull('seen_until').delete()
  for (const table of ['occurrences', 'group_absences', 'closed_periods'])
    await ofYear(table).where('shown_at', '>', now).update({ shown_at: null })
}
