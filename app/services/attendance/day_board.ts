import { DateTime } from 'luxon'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type { Grant } from '#contracts/rights'
import Absence from '#models/absence'
import Occurrence from '#models/occurrence'
import SchoolSettings from '#models/school_settings'
import { periodsOf } from '#services/absences/periods'
import { findStatements, hoursOn } from '#services/absences/statement_reader'
import { lastNoticesOf } from '#services/absences/warn_families'
import { listExpected, listNoted } from '#services/attendance/marks'
import { namePupils } from '#services/attendance/pupils'
import { describeAbsence, describeHandling } from '#services/attendance/shown_absence'
import { schoolTime } from '#services/calendar'
import FamilyService from '#services/family_service'
import { groupBy } from '#services/group_by'
import { byName } from '#services/names'
import type { Rights } from '#services/rights_service'
import { describeLesson, withDetails } from '#services/schedules'

const USUAL_DELAY = 15

/**
 * A list that took longer than this to arrive was kept on a device without a network
 */
const LATE_AFTER_MINUTES = 10

const LATE_LISTS = `
  select distinct on (r.occurrence_id) r.occurrence_id as "lessonId",
    s.device_time as "madeAt", s.created_at as "receivedAt"
  from roll_call_submissions s join roll_calls r on r.id = s.roll_call_id
  where r.occurrence_id = any(:lessons)
    and s.created_at - s.device_time > make_interval(mins => :minutes)
  order by r.occurrence_id, s.created_at desc`

/**
 * A class that is out has nobody to call, even when its lesson was not cancelled
 */
const HAS_PUPIL = `
  og.occurrence_id = occurrences.id
  and e.starts_on <= occurrences.held_on
  and (e.ends_on is null or e.ends_on >= occurrences.held_on)
  and not exists (
    select from group_absences ga join enrolments ge on ge.group_id = ga.group_id
    where ge.pupil_id = e.pupil_id and ga.seen_until is null
      and ge.starts_on <= occurrences.held_on
      and (ge.ends_on is null or ge.ends_on >= occurrences.held_on)
      and (ga.starts_on, ga.start_minute) < (occurrences.held_on, occurrences.end_minute)
      and (ga.ends_on, ga.end_minute) > (occurrences.held_on, occurrences.start_minute))`

const toISO = (moment: Date) => DateTime.fromJSDate(moment).toUTC().toISO()!

/**
 * The lessons of a day that have begun, with those that nobody has called in time
 */
async function readLessons(
  rights: Rights,
  day: string,
  minute: number,
  delay: number,
  client: QueryClientContract
) {
  const begun = await Occurrence.query({ client })
    .where({ heldOn: day, isCancelled: false })
    .where('startMinute', '<=', minute)
    .whereExists((query) =>
      query
        .from('occurrence_groups as og')
        .join('enrolments as e', 'e.group_id', 'og.group_id')
        .whereRaw(HAS_PUPIL)
        .where(rights.pupils('attendance.day', 'e.pupil_id') as any)
    )
  const ids = begun.map(({ id }) => id)
  const calls = await client
    .from('roll_calls')
    .whereIn('occurrence_id', ids)
    .whereNotNull('finished_at')
    .select('occurrence_id')
  const called = new Set(calls.map((row) => row.occurrence_id as string))
  const missing = begun.filter(
    ({ id, startMinute }) => !called.has(id) && startMinute + delay <= minute
  )
  const uncalled = await withDetails(
    Occurrence.query({ client }).whereIn(
      'id',
      missing.map(({ id }) => id)
    )
  )
  const { rows } = await client.rawQuery(LATE_LISTS, {
    lessons: ids,
    minutes: LATE_AFTER_MINUTES,
  } as any)
  const late = await withDetails(
    Occurrence.query({ client }).whereIn(
      'id',
      rows.map(({ lessonId }: { lessonId: string }) => lessonId)
    )
  )
  const lists = new Map<string, { madeAt: Date; receivedAt: Date }>(
    rows.map((row: { lessonId: string; madeAt: Date; receivedAt: Date }) => [row.lessonId, row])
  )
  return {
    begun: begun.length,
    called: called.size,
    uncalled: uncalled.map((lesson) => ({ lesson: describeLesson(lesson) })),
    lateLists: late.map((lesson) => {
      const { madeAt, receivedAt } = lists.get(lesson.id)!
      return {
        lesson: describeLesson(lesson),
        madeAt: toISO(madeAt),
        receivedAt: toISO(receivedAt),
      }
    }),
  }
}

/**
 * Keeps the pupils whose absences this person can handle, without their own family
 */
async function readReach(pupilIds: string[], rights: Rights, client: QueryClientContract) {
  const handled = await rights.explainEach('attendance.handle', pupilIds, client)
  const family = await new FamilyService(client).relativesOf(rights.personId)
  const isRelative = (id: string) => id === rights.personId || family.has(id)
  const grants = [...handled].filter(([id]) => !isRelative(id)).map(([, grant]) => grant)
  return { handled, isRelative, grants }
}

/**
 * Minutes after which a lesson that nobody has called is shown to the school life
 */
export async function readRollCallDelay(client: QueryClientContract) {
  const settings = await SchoolSettings.first({ client })
  return settings?.rollCallDelay ?? USUAL_DELAY
}

/**
 * Reads the day as the school life follows it. It tells how many lessons were called: an empty
 * list of absences never means by itself that everybody is there.
 */
export async function readDayBoard(day: string, rights: Rights, client: QueryClientContract) {
  const now = schoolTime()
  const minute = day < now.day ? 24 * 60 : day > now.day ? -1 : now.minute
  const rollCallDelay = await readRollCallDelay(client)

  const every = await Absence.query({ client })
    .where('heldOn', day)
    .whereNull('voidedAt')
    .where(rights.pupils('attendance.day', 'pupil_id') as any)
    .orderBy('startMinute')
  const everyNoted = await listNoted({ from: day, to: day }, null, client)
  const said = await findStatements(null, { from: day, to: day }, client)
  const saidOf = groupBy(said, ({ pupilId }) => pupilId)
  const ids = [...new Set([...every, ...everyNoted, ...said].map(({ pupilId }) => pupilId))]
  const seen = await rights.explainEach('attendance.day', ids, client)
  const noted = everyNoted.filter(({ pupilId }) => seen.has(pupilId))
  const people = await namePupils(seen.keys(), day, client)
  const pupil = (id: string) => people.get(id)!

  const awayIds = [...new Set(every.map(({ pupilId }) => pupilId))]
  const { handled, isRelative, grants } = await readReach(awayIds, rights, client)
  const warned = await lastNoticesOf(
    every.map(({ id }) => id),
    client
  )
  const expected = await listExpected(awayIds, day, minute, client)
  const expectedOf = groupBy(expected, ({ pupilId }) => pupilId)
  const lessons = new Map(expected.map(({ lesson }) => [lesson.id, lesson]))
  const toCheck = ({ pupilId, startMinute }: Absence) =>
    periodsOf(expectedOf(pupilId))
      .filter((period) => period.startMinute === startMinute)
      .flatMap((period) => period.toCheck.map((id) => lessons.get(id)!))

  const byPupil = (one: { pupil: any }, other: { pupil: any }) => byName(one.pupil, other.pupil)
  const content = {
    day,
    readAt: DateTime.now().toUTC().toISO()!,
    rollCallDelay,
    ...(await readLessons(rights, day, minute, rollCallDelay, client)),
    absences: every
      .map((row) => ({
        ...describeAbsence(row),
        pupil: pupil(row.pupilId),
        isRelative: isRelative(row.pupilId),
        toCheck: toCheck(row),
        handling:
          handled.has(row.pupilId) && !isRelative(row.pupilId)
            ? describeHandling(row, saidOf(row.pupilId), warned.get(row.id))
            : null,
      }))
      .sort(byPupil),
    announced: [...new Set(said.map(({ pupilId }) => pupilId))]
      .filter((id) => seen.has(id) && !isRelative(id))
      .map((id) => ({ pupil: pupil(id), hours: hoursOn(day, saidOf(id)) }))
      .sort(byPupil),
    lates: noted
      .filter(({ state }) => state === 'late')
      .map(({ pupilId, lesson, lateMinutes }) => ({
        pupil: pupil(pupilId),
        lesson,
        minutes: lateMinutes!,
      })),
    out: noted
      .filter(({ isOut }) => isOut)
      .map(({ pupilId, lesson, exitTo, exitMinute }) => ({
        pupil: pupil(pupilId),
        lesson,
        to: exitTo!,
        minute: exitMinute!,
      })),
  }
  const used: Grant[] = [...rights.of('attendance.day').slice(0, 1), ...seen.values(), ...grants]
  return { content, grants: [...new Set(used)] }
}
