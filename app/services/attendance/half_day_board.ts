import { DateTime } from 'luxon'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type { Grant } from '#contracts/rights'
import Absence from '#models/absence'
import ThresholdFollowUp from '#models/threshold_follow_up'
import { isExempted, isGroupOut } from '#services/absences/exempted'
import { findStatements } from '#services/absences/statement_reader'
import { familyStateOf } from '#services/absences/statements'
import {
  halfDaysOf,
  reachedThreshold,
  type Extent,
  type HalfDay,
  type HalfDayRules,
  type LessonForHalfDay,
} from '#services/attendance/half_days'
import type { Days } from '#services/attendance/marks'
import { namePupils } from '#services/attendance/pupils'
import { readAttendanceSettings } from '#services/attendance/settings'
import { schoolTime } from '#services/calendar'
import FamilyService from '#services/family_service'
import { groupBy } from '#services/group_by'
import { byName, describeName } from '#services/names'
import type { Rights } from '#services/rights_service'

/**
 * Only the days with an absence are read
 */
const LESSONS = `
  select distinct on (e.pupil_id, o.held_on, o.id) e.pupil_id as "pupilId", cast(o.held_on as text) as date,
    o.id, o.start_minute as "startMinute", o.end_minute as "endMinute",
    case when a.state = 'absent' then 'absent' when a.state is null then 'unknown' else 'there' end
      as mark,
    exists (select from absences b left join absence_reasons r on r.id = b.reason_id
      where b.pupil_id = e.pupil_id and b.held_on = o.held_on and b.voided_at is null
        and b.start_minute < o.end_minute and o.start_minute < b.end_minute
        and b.school_state = 'accepted' and not coalesce(r.is_counted, false)) as "isExcused"
  from (select distinct pupil_id, held_on from absences
      where held_on between :from and :to and voided_at is null and pupil_id = any(:pupils)) d
    join enrolments e on e.pupil_id = d.pupil_id and e.starts_on <= d.held_on
      and (e.ends_on is null or e.ends_on >= d.held_on)
    join occurrence_groups og on og.group_id = e.group_id
    join occurrences o on o.id = og.occurrence_id and o.held_on = d.held_on
    left join roll_calls c on c.occurrence_id = o.id
    left join attendances a on a.roll_call_id = c.id and a.pupil_id = e.pupil_id
  where not o.is_cancelled
    and not ${isExempted('e.pupil_id')}
    and (a.state is not null or not ${isGroupOut('e.pupil_id', 'o')})
    and exists (select from course_groups cg join enrolments ce on ce.group_id = cg.group_id
      where cg.course_id = o.course_id and ce.pupil_id = e.pupil_id and ce.starts_on <= o.held_on
        and (ce.ends_on is null or ce.ends_on >= o.held_on))`

export type DatedHalfDay = HalfDay & { date: string }

type Counts = Record<Extent, number>

export interface MonthOfHalfDays {
  month: string
  missed: Counts

  /**
   * Those without a valid reason, which count for the thresholds
   */
  unexcused: Counts

  /**
   * Those that would be whole ones, but for lessons that nobody has called
   */
  toCheck: number
  reached: 0 | 1 | 2
}

const monthOf = (day: string) => day.slice(0, 7)

/**
 * The first and the last days of a month such as "2026-10"
 */
export function daysOfMonth(month: string): Days {
  const from = DateTime.fromISO(`${month}-01`)
  return { from: from.toISODate()!, to: from.endOf('month').toISODate()! }
}

/**
 * Lists the half-days that these pupils have missed, the last first
 */
export async function listHalfDays(
  pupilIds: string[],
  { from, to }: Days,
  { halfDayCut }: HalfDayRules,
  client: QueryClientContract
): Promise<(pupilId: string) => DatedHalfDay[]> {
  const { rows } = await client.rawQuery(LESSONS, { from, to, pupils: pupilIds } as any)
  type Row = LessonForHalfDay & { pupilId: string; date: string }
  const lessons: Row[] = rows
  const dates = [...new Set(lessons.map(({ date }) => date))].toSorted().toReversed()
  const lessonsOf = groupBy(lessons, ({ pupilId, date }) => `${pupilId} ${date}`)
  return (pupilId) =>
    dates.flatMap((date) =>
      halfDaysOf(lessonsOf(`${pupilId} ${date}`), halfDayCut)
        .toReversed()
        .map((half) => ({ date, ...half }))
    )
}

function countOf(halfDays: DatedHalfDay[], kind: 'missed' | 'unexcused'): Counts {
  const count = (extent: Extent) => halfDays.filter((half) => half[kind] === extent).length
  return { whole: count('whole'), part: count('part') }
}

/**
 * Counts the half-days month by month, the last first
 */
export function countMonths(halfDays: DatedHalfDay[], rules: HalfDayRules): MonthOfHalfDays[] {
  const halvesOf = groupBy(halfDays, ({ date }) => monthOf(date))
  return [...new Set(halfDays.map(({ date }) => monthOf(date)))].map((month) => {
    const halves = halvesOf(month)
    const unexcused = countOf(halves, 'unexcused')
    return {
      month,
      missed: countOf(halves, 'missed'),
      unexcused,
      toCheck: halves.filter(({ isToCheck }) => isToCheck).length,
      reached: reachedThreshold(unexcused, rules),
    }
  })
}

/**
 * Tells who has looked after a threshold, or null. Looking after the second one is enough for
 * the first.
 */
export async function readFollowUps(
  pupilIds: string[],
  { from, to }: Days,
  client: QueryClientContract
) {
  const rows = await ThresholdFollowUp.query({ client })
    .whereBetween('month', [`${monthOf(from)}-01`, to])
    .whereIn('pupilId', pupilIds)
    .preload('author')
  return (pupilId: string, month: string, threshold: number) => {
    const row = rows.find(
      (one) => one.pupilId === pupilId && monthOf(one.month) === month && one.threshold >= threshold
    )
    return row ? { by: describeName(row.author), at: row.createdAt.toUTC().toISO()! } : null
  }
}

/**
 * Lists the pupils who have reached a threshold of the school in a month. It is a task for the
 * school life: nothing is ever sent to anybody.
 */
export async function readThresholds(month: string, rights: Rights, client: QueryClientContract) {
  const days = daysOfMonth(month)
  const rules = await readAttendanceSettings(client)
  const family = await new FamilyService(client).relativesOf(rights.personId)
  const away = await Absence.query({ client })
    .whereBetween('heldOn', [days.from, days.to])
    .whereNull('voidedAt')
    .whereNotIn('pupilId', [...family, rights.personId])
    .where(rights.pupils('attendance.handle', 'pupil_id') as any)
  const awayIds = [...new Set(away.map(({ pupilId }) => pupilId))]
  const halvesOf = await listHalfDays(awayIds, days, rules, client)
  const reached = awayIds.flatMap((pupilId) =>
    countMonths(halvesOf(pupilId), rules)
      .filter((one) => one.reached > 0)
      .map((counts) => ({ pupilId, ...counts }))
  )
  const ids = reached.map(({ pupilId }) => pupilId)
  const people = await namePupils(ids, dayToName(days), client)
  const statementsOf = groupBy(await findStatements(ids, days, client), ({ pupilId }) => pupilId)
  const absencesOf = groupBy(away, ({ pupilId }) => pupilId)
  const isWaiting = (row: Absence) =>
    row.schoolState === 'open' && familyStateOf(row, statementsOf(row.pupilId)) === 'justified'
  const handledOf = await readFollowUps(ids, days, client)
  const used: Grant[] = await rights.explainAll('attendance.handle', ids, client)
  return {
    grants: used.length > 0 ? used : rights.of('attendance.handle').slice(0, 1),
    content: {
      month,
      pupils: reached
        .map(({ pupilId, month: _month, ...counts }) => ({
          pupil: people.get(pupilId)!,
          ...counts,
          waiting: absencesOf(pupilId).filter(isWaiting).length,
          handled: handledOf(pupilId, month, counts.reached),
        }))
        .sort((one, other) => other.reached - one.reached || byName(one.pupil, other.pupil)),
    },
  }
}

/**
 * The class of a pupil is the last one that they had in these days
 */
export function dayToName({ to }: Days) {
  const { day } = schoolTime()
  return to < day ? to : day
}
