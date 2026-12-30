import { DateTime } from 'luxon'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type { AttendanceState, Noted } from '#contracts/attendance'
import type { Action } from '#contracts/rights'
import AttendanceChange from '#models/attendance_change'
import Exemption from '#models/exemption'
import Occurrence from '#models/occurrence'
import Person from '#models/person'
import RollCall from '#models/roll_call'
import SchoolYear from '#models/school_year'
import { schoolTime } from '#services/calendar'
import { groupBy } from '#services/group_by'
import { byName, describeName } from '#services/names'
import { hasBegun } from '#services/occurrences/plan'
import { findStatements, hoursOn } from '#services/absences/statement_reader'
import { type Period, touches } from '#services/absences/statements'
import type { Rights } from '#services/rights_service'
import { reachOf } from '#services/roll_calls/reach'
import { describeNoted } from '#services/roll_calls/roll_call_writer'
import { describeLesson, withDetails } from '#services/schedules'

const NEW_FOR_DAYS = 7
const MOST_CORRECTIONS = 500

/**
 * What the last lesson called before this one, on the same day, says of each pupil
 */
const JUST_BEFORE = `
  select distinct on (a.pupil_id) a.pupil_id as "pupilId", a.state, o.start_minute as "startMinute"
  from attendances a
    join roll_calls r on r.id = a.roll_call_id
    join occurrences o on o.id = r.occurrence_id
  where a.pupil_id = any(:pupils) and o.held_on = :day and o.end_minute <= :minute
  order by a.pupil_id, o.start_minute desc`

const describeCall = ({ finishedAt, finisher, updatedAt }: RollCall) => ({
  isFinished: finishedAt !== null,
  finishedAt: finishedAt?.toUTC().toISO() ?? null,
  finishedBy: finishedAt ? describeName(finisher) : null,
  updatedAt: updatedAt.toUTC().toISO()!,
})

/**
 * When a pupil whose absence is announced should come in or go out during a lesson. Nothing is
 * told of what comes before or after it.
 */
function expectedDuring({ heldOn, startMinute, endMinute }: Occurrence, said: Period[]) {
  const isDuring = (minute: number) => startMinute < minute && minute < endMinute
  const hours = hoursOn(heldOn, said)
  return {
    arrivesAt: hours.map((one) => one.endMinute).find(isDuring) ?? null,
    leavesAt: hours.map((one) => one.startMinute).find(isDuring) ?? null,
  }
}

interface Seen {
  pupilId: string
  state: AttendanceState
  startMinute: number
}

/**
 * What to tick for an announced pupil before anybody has called them, or null for those who should
 * be there. Somebody who came all the same, and was seen there earlier, is not away any more.
 */
function expectedMark(
  { heldOn, startMinute }: Occurrence,
  { arrivesAt }: ReturnType<typeof expectedDuring>,
  said: Period[],
  before?: Seen
): Noted | null {
  const isAwayAt = (minute: number) =>
    hoursOn(heldOn, said).some((one) => one.startMinute <= minute && minute < one.endMinute)
  const hasCome = !!before && before.state !== 'absent' && isAwayAt(before.startMinute)
  if (hasCome || !isAwayAt(startMinute)) return null
  if (arrivesAt === null) return { state: 'absent', lateMinutes: null, exit: null }
  return { state: 'late', lateMinutes: arrivesAt - startMinute, exit: null }
}

/**
 * Finds a lesson with the pupils that the person can call there, or null.
 */
async function openLesson(
  id: string,
  rights: Rights,
  client: QueryClientContract,
  action?: Action
) {
  const lesson = await withDetails(Occurrence.query({ client }).where('id', id)).first()
  const reach = lesson && (await reachOf(lesson, rights, client, action))
  return lesson && reach ? { lesson, reach } : null
}

/**
 * Reads the list to call, by name. "attendance" is null for a pupil whom nobody has noted: once
 * the roll call is finished, this one has to be checked. "isAnnounced" tells that
 * the family has warned the school, without saying why; "arrivesAt" and "leavesAt" give the hour,
 * when it is during the lesson, and "expected" what to tick at first. "joinedOn" is only given to somebody
 * new, and "absentSince" to who missed the lesson just before. "exemption" tells whether the pupil
 * has to come all the same.
 */
export async function readRollCall(id: string, rights: Rights, client: QueryClientContract) {
  const found = await openLesson(id, rights, client)
  if (!found) return null
  const { lesson, reach } = found
  const ids = [...reach.pupils.keys()]
  const people = await Person.query({ client }).whereIn('id', ids)
  const call = await RollCall.query({ client })
    .where('occurrenceId', id)
    .preload('finisher')
    .preload('attendances', (one) => one.whereIn('pupilId', ids))
    .first()
  const noted = new Map(call?.attendances.map((row) => [row.pupilId, row]))
  const { rows } = await client.rawQuery(JUST_BEFORE, {
    pupils: ids as any,
    day: lesson.heldOn,
    minute: lesson.startMinute,
  })
  const seenBefore = new Map(rows.map((row: Seen) => [row.pupilId, row])) as Map<string, Seen>
  const said = await findStatements(ids, { from: lesson.heldOn, to: lesson.heldOn }, client)
  const saidOf = groupBy(
    said.filter((one) => touches(one, lesson)),
    ({ pupilId }) => pupilId
  )
  const exempted = await Exemption.query({ client })
    .whereIn('pupilId', ids)
    .where('subjectId', lesson.subjectId)
    .where('startsOn', '<=', lesson.heldOn)
    .where('endsOn', '>=', lesson.heldOn)
  const exemptions = new Map(exempted.map((one) => [one.pupilId, { mustAttend: one.mustAttend }]))
  const year = await SchoolYear.findOrFail(lesson.schoolYearId, { client })
  const since = DateTime.fromISO(lesson.heldOn).minus({ days: NEW_FOR_DAYS }).toISODate()!
  const isNew = (joinedOn: string) => joinedOn > since && joinedOn > year.startsOn
  return {
    grants: reach.grants,
    content: {
      lesson: describeLesson(lesson),
      rollCall: call && describeCall(call),
      canWrite: !lesson.isCancelled && hasBegun(lesson, schoolTime()),
      isWhole: reach.isWhole,
      pupils: people
        .map((person) => {
          const row = noted.get(person.id)
          const { joinedOn } = reach.pupils.get(person.id)!
          const own = saidOf(person.id)
          const hours = expectedDuring(lesson, own)
          const before = seenBefore.get(person.id)
          return {
            ...describeName(person),
            joinedOn: joinedOn && isNew(joinedOn) ? joinedOn : null,
            isAnnounced: own.length > 0,
            ...hours,
            expected: expectedMark(lesson, hours, own, before),
            exemption: exemptions.get(person.id) ?? null,
            absentSince: before?.state === 'absent' ? before.startMinute : null,
            isRelative: reach.relatives.has(person.id),
            attendance: row
              ? { ...describeNoted(row), version: row.version, isFromSchool: row.isFromSchool }
              : null,
          }
        })
        .sort(byName),
    },
  }
}

/**
 * Lists the lessons that the person gives today, and what is already known of each. It names
 * nobody.
 */
export async function listLessonsToCall(rights: Rights, client: QueryClientContract) {
  const { day } = schoolTime()
  const teachers = rights
    .of('attendance.call')
    .filter(({ scope }) => scope.kind === 'taught')
    .map(({ personId }) => personId)
  const lessons = await withDetails(
    Occurrence.query({ client })
      .where('heldOn', day)
      .whereHas('teachers', (teacher) => teacher.whereIn('people.id', teachers))
  )
  const calls = await RollCall.query({ client })
    .whereIn(
      'occurrenceId',
      lessons.map(({ id }) => id)
    )
    .preload('finisher')
    .preload('attendances')
  const callsOf = groupBy(calls, ({ occurrenceId }) => occurrenceId)
  return {
    day,
    lessons: lessons.map((lesson) => {
      const [call] = callsOf(lesson.id)
      const count = (state: string) => call.attendances.filter((one) => one.state === state).length
      return {
        ...describeLesson(lesson),
        rollCall: call
          ? { ...describeCall(call), absent: count('absent'), late: count('late') }
          : null,
      }
    }),
  }
}

/**
 * Lists the last corrections of a lesson, the oldest first, for the pupils that the person can
 * correct: calling a lesson is not enough. "isApplied" is false for a note that came too late, and was not kept.
 */
export async function listCorrections(id: string, rights: Rights, client: QueryClientContract) {
  const found = await openLesson(id, rights, client, 'attendance.correct')
  if (!found) return null
  const changes = await AttendanceChange.query({ client })
    .whereHas('attendance', (attendance) =>
      attendance
        .whereIn('pupilId', [...found.reach.pupils.keys()])
        .whereRaw('roll_call_id in (select id from roll_calls where occurrence_id = ?)', [id])
    )
    .preload('attendance')
    .preload('author')
    .orderBy('createdAt', 'desc')
    .orderBy('id', 'desc')
    .limit(MOST_CORRECTIONS)
  return {
    grants: found.reach.grants,
    content: {
      changes: changes.toReversed().map((one) => ({
        id: one.id,
        pupilId: one.attendance.pupilId,
        before: one.before,
        after: one.after,
        isApplied: one.isApplied,
        author: describeName(one.author),
        at: one.createdAt.toUTC().toISO()!,
      })),
    },
  }
}
