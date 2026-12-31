import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  type Decider,
  isSuspendable,
  isTemporaryExclusion,
  type MeasureType,
} from '#contracts/pupil_record'
import {
  DetentionRoomTaken,
  MeasureInvalid,
  PupilBusy,
  SupervisorBusy,
} from '#exceptions/record_exceptions'
import { isExpected } from '#services/occurrences/expected'

const LONGEST_EXCLUSION = 8
const SUNDAY = 7

export interface MeasureDetails {
  type: MeasureType
  reason: string
  task?: string | null
  startsOn?: string | null
  endsOn?: string | null
  startMinute?: number | null
  endMinute?: number | null
  roomId?: string | null
  supervisorId?: string | null
  hours?: number | null
  decidedBy?: Decider | null
  heardOn?: string | null
  suspendedUntil?: string | null
}

/**
 * Days from Monday to Saturday, both ends included
 */
function countWorkingDays(from: string, to: string) {
  let count = 0
  for (
    let day = DateTime.fromISO(from, { zone: 'utc' });
    day.toISODate()! <= to && count <= LONGEST_EXCLUSION;
    day = day.plus({ days: 1 })
  )
    if (day.weekday !== SUNDAY) count += 1
  return count
}

/**
 * Keeps what goes with a type of measure, and refuses what contradicts it. What is only missing
 * is refused when somebody decides.
 */
export function shapeOf(given: MeasureDetails) {
  const { type } = given
  const isDetention = type === 'detention'
  const hasDays =
    isDetention || isTemporaryExclusion(type) || ['community_service', 'access_ban'].includes(type)
  const startsOn = (hasDays && given.startsOn) || null
  const endsOn = isDetention ? startsOn : (hasDays && given.endsOn) || null
  const startMinute = isDetention ? (given.startMinute ?? null) : null
  const endMinute = isDetention ? (given.endMinute ?? null) : null
  if (endsOn && (!startsOn || endsOn < startsOn)) throw new MeasureInvalid()
  if ((startMinute === null) !== (endMinute === null)) throw new MeasureInvalid()
  if (startMinute !== null && (!startsOn || endMinute! <= startMinute)) throw new MeasureInvalid()
  if (isTemporaryExclusion(type)) {
    if (!startsOn !== !endsOn) throw new MeasureInvalid()
    if (startsOn && countWorkingDays(startsOn, endsOn!) > LONGEST_EXCLUSION)
      throw new MeasureInvalid()
  }
  return {
    ...{ type, startsOn, endsOn, startMinute, endMinute },
    reason: given.reason,
    task: given.task ?? null,
    roomId: isDetention ? (given.roomId ?? null) : null,
    supervisorId: isDetention ? (given.supervisorId ?? null) : null,
    hours: type === 'community_service' ? (given.hours ?? null) : null,
    decidedBy: given.decidedBy ?? null,
    heardOn: given.heardOn ?? null,
    suspendedUntil: isSuspendable(type) ? (given.suspendedUntil ?? null) : null,
  }
}

export type MeasureShape = ReturnType<typeof shapeOf>

/**
 * Checks that nothing is missing when a sanction is decided. The pupil has been heard first, only
 * the board expels, and a measure that is not carried out yet needs no day.
 */
export function checkDecided(shape: Omit<MeasureShape, 'reason' | 'task'>, day: string) {
  const { type, startsOn, endsOn, hours, heardOn, decidedBy, suspendedUntil } = shape
  const needsDays = (isTemporaryExclusion(type) && !suspendedUntil) || type === 'access_ban'
  const isWhole =
    decidedBy !== null &&
    (type === 'access_ban' || (heardOn !== null && heardOn <= day)) &&
    (type !== 'expulsion' || decidedBy === 'board') &&
    (type !== 'community_service' || hours !== null) &&
    (!needsDays || (startsOn !== null && endsOn !== null)) &&
    (!suspendedUntil || suspendedUntil > day)
  if (!isWhole) throw new MeasureInvalid()
}

const LESSONS = `
  select 1 from occurrences o join occurrence_groups og on og.occurrence_id = o.id
    join enrolments e on e.group_id = og.group_id and e.starts_on <= o.held_on
      and (e.ends_on is null or e.ends_on >= o.held_on)
  where e.pupil_id = :pupil and o.held_on = :day and not o.is_cancelled
    and o.start_minute < :end and o.end_minute > :start and ${isExpected('e.pupil_id')}
  union all
  select 1 from measures m
  where m.pupil_id = :pupil and m.type = 'detention' and m.state in ('given', 'done')
    and m.starts_on = :day and m.start_minute < :end and m.end_minute > :start
    and m.id is distinct from cast(:measure as uuid)
  limit 1`

/**
 * What is over several days goes from a minute of the first one to a minute of the last one
 */
const crosses = (table: string) => `
  (${table}.starts_on, ${table}.start_minute) < (cast(:day as date), cast(:end as integer))
  and (${table}.ends_on, ${table}.end_minute) > (cast(:day as date), cast(:start as integer))`

/**
 * A room that was booked by whoever gives the detention, or watches over it, was booked for it
 */
const ROOMS = `
  select 1 from occurrences o join occurrence_rooms r on r.occurrence_id = o.id
  where r.room_id = :room and o.held_on = :day and not o.is_cancelled
    and o.start_minute < :end and o.end_minute > :start
  union all
  select 1 from bookings b
  where b.room_id = :room and b.state = 'accepted' and ${crosses('b')}
    and (b.kind = 'closure' or b.asked_by <> all(cast(:own as uuid[])))
  limit 1`

/**
 * An absence is not told: only what the timetable of a teacher already shows
 */
const SUPERVISORS = `
  select 1 from occurrences o join occurrence_teachers t on t.occurrence_id = o.id
  where t.teacher_id = :supervisor and o.held_on = :day and not o.is_cancelled
    and o.start_minute < :end and o.end_minute > :start
  union all
  select 1 from teacher_absences a
  where a.teacher_id = :supervisor and a.kind = 'duty' and ${crosses('a')}
  limit 1`

/**
 * Checks that the pupil, the room and the person who watches are free for a detention. Several
 * pupils share its room.
 */
export async function checkFree(
  { startsOn, startMinute, endMinute, roomId, supervisorId }: MeasureShape,
  { pupilId, measureId, givenBy }: { pupilId: string; measureId: string | null; givenBy: string },
  trx: TransactionClientContract
) {
  if (!startsOn || startMinute === null || endMinute === null) return
  const hours = { day: startsOn, start: startMinute, end: endMinute }
  const finds = async (sql: string, bindings: object) => {
    const { rows } = await trx.rawQuery(sql, { ...hours, ...bindings } as any)
    return rows.length > 0
  }
  if (await finds(LESSONS, { pupil: pupilId, measure: measureId })) throw new PupilBusy()
  const own = [givenBy, supervisorId ?? givenBy]
  if (roomId && (await finds(ROOMS, { room: roomId, own }))) throw new DetentionRoomTaken()
  if (supervisorId && (await finds(SUPERVISORS, { supervisor: supervisorId })))
    throw new SupervisorBusy()
}
