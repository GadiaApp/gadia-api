import { randomUUID } from 'node:crypto'
import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Noted } from '#contracts/attendance'
import { ArrivalInvalid } from '#exceptions/attendance_exceptions'
import type Absence from '#models/absence'
import Attendance from '#models/attendance'
import StudyAttendance from '#models/study_attendance'
import StudyCall from '#models/study_call'
import { refreshAbsences } from '#services/absences/refresh'
import { type ExpectedLesson, listExpected } from '#services/attendance/marks'
import { schoolTime } from '#services/calendar'
import type { Rights } from '#services/rights_service'
import RollCallWriter from '#services/roll_calls/roll_call_writer'

const END_OF_DAY = 1440
const PRESENT: Noted = { state: 'present', lateMinutes: null, exit: null }

/**
 * The lessons of these absences are locked before their pupils, in the same order as a roll call
 */
export async function lockLessonsOf(absenceId: string, trx: TransactionClientContract) {
  await trx.rawQuery(
    `select from school_years where id in (
       select o.school_year_id from occurrences o join absences a on a.held_on = o.held_on
       where a.id = ?) order by id for key share`,
    [absenceId]
  )
  await trx.rawQuery(
    `select from occurrences where id in (
       select o.id from occurrences o
         join absences a on a.held_on = o.held_on and a.id = ?
         join occurrence_groups og on og.occurrence_id = o.id
         join enrolments e on e.group_id = og.group_id and e.pupil_id = a.pupil_id)
     order by id for update`,
    [absenceId]
  )
}

export const hasPassed = ({ heldOn }: Absence, minute: number) => {
  const now = schoolTime()
  return heldOn < now.day || (heldOn === now.day && minute <= now.minute)
}

/**
 * What a lesson becomes once somebody is known to have arrived at this minute, or null when it
 * does not change. A lesson that nobody has called yet only learns of a late arrival.
 */
export function noteOnArrival(
  { startMinute, endMinute, mark }: Pick<ExpectedLesson, 'startMinute' | 'endMinute' | 'mark'>,
  arrival: number
): Noted | null {
  if (mark === 'there' || endMinute <= arrival) return null
  if (startMinute < arrival)
    return { state: 'late', lateMinutes: arrival - startMinute, exit: null }
  return mark === 'absent' ? PRESENT : null
}

/**
 * Corrects the roll calls of an absence when the pupil was there from a minute on. The absence
 * then ends with the last lesson that was really missed, or becomes a mere delay. Returns false
 * when the pupil came back between two lessons, and no roll call has to change.
 */
export async function noteArrival(
  { pupilId, heldOn, startMinute }: Absence,
  arrival: number,
  rights: Rights,
  trx: TransactionClientContract
): Promise<boolean> {
  const now = schoolTime()
  const until = heldOn < now.day ? END_OF_DAY : now.minute
  const expected = await listExpected([pupilId], heldOn, until, trx)
  const changed = expected
    .filter((lesson) => lesson.startMinute >= startMinute)
    .flatMap((lesson) => {
      const noted = noteOnArrival(lesson, arrival)
      return noted ? [{ id: lesson.id, noted }] : []
    })
  if (arrival <= startMinute) throw new ArrivalInvalid()
  if (changed.length === 0) return false

  const inStudy = await StudyAttendance.query({ client: trx })
    .where({ pupilId, isPresent: false })
    .whereIn(
      'studyCallId',
      changed.map(({ id }) => id)
    )
  for (const row of inStudy) await row.merge({ isPresent: true }).save()
  const calls = new Set(inStudy.map(({ studyCallId }) => studyCallId))
  await StudyCall.query({ client: trx })
    .whereIn('id', [...calls])
    .increment('version', 1)
  const writer = new RollCallWriter(rights, trx)
  for (const { id, noted } of changed.filter((one) => !calls.has(one.id))) {
    const known = await Attendance.query({ client: trx })
      .where({ pupilId })
      .whereRaw('roll_call_id in (select id from roll_calls where occurrence_id = ?)', [id])
      .first()
    const sending = { id: randomUUID(), deviceTime: DateTime.now().toISO()! }
    await writer.note(id, sending, { pupilId, ...noted, seen: known?.version ?? 0 })
  }
  await refreshAbsences([pupilId], heldOn, trx)
  return true
}
