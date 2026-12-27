import { createHash } from 'node:crypto'
import { DateTime } from 'luxon'
import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import {
  ChangedMeanwhile,
  ReferenceNotFound,
  StructureNotFound,
} from '#exceptions/structure_exceptions'
import {
  ConflictsLeft,
  LessonsAfterwards,
  NotDraft,
  TimetableOver,
  WeeksMissing,
} from '#exceptions/timetable_exceptions'
import ConflictAgreement, { type ConflictCode } from '#models/conflict_agreement'
import Course from '#models/course'
import Enrolment from '#models/enrolment'
import Lesson from '#models/lesson'
import Timetable from '#models/timetable'
import { dayBefore, today } from '#services/calendar'
import { findClashes } from '#services/occurrences/clashes'
import { loadCalendar } from '#services/occurrences/load'
import {
  isChanged,
  type OccurrencePlan,
  type PlannedOccurrence,
  type StoredOccurrence,
} from '#services/occurrences/plan'
import { preparePlan } from '#services/occurrences/sync'
import { writePlan } from '#services/occurrences/write'
import { describeName } from '#services/names'
import { compareTimetables } from '#services/timetable_differences'
import { lockDraft } from '#services/timetable_manager'
import { loadBoard } from '#services/week_board/load'
import type { Issue } from '#services/week_board/types'
import { listWeeks } from '#services/year_weeks'

export interface Conflict {
  code: ConflictCode
  targetId: string | null
  lessonIds: string[]
}

const keyOf = ({ code, targetId, lessonIds }: Conflict | Issue) =>
  [code, targetId, ...lessonIds.toSorted()].join(' ')

const describeAgreement = (one: ConflictAgreement): Conflict => ({
  code: one.code,
  targetId: one.targetId,
  lessonIds: [one.lessonId, one.otherLessonId],
})

const describeChange = (one: StoredOccurrence) => ({
  occurrenceId: one.id,
  courseId: one.courseId,
  heldOn: one.heldOn,
  startMinute: one.startMinute,
  endMinute: one.endMinute,
  isCancelled: one.isCancelled,
  isMoved: one.isMoved,
})

/**
 * Lists the timetables that the new one takes the place of, with their new last
 * day. Null when nothing of them is left.
 */
async function listReplaced(
  timetable: Timetable,
  client: QueryClientContract
): Promise<{ startsOn: string; replaced: { timetable: Timetable; endsOn: string | null }[] }> {
  const day = today()
  if (timetable.endsOn < day) throw new TimetableOver()
  const published = await Timetable.query({ client })
    .where({ schoolYearId: timetable.schoolYearId, state: 'published' })
    .where('startsOn', '<=', timetable.endsOn)
    .where('endsOn', '>=', timetable.startsOn)
    .orderBy('startsOn')
  const startsOn = published.length > 0 && timetable.startsOn < day ? day : timetable.startsOn
  const crossed = published.filter(({ endsOn }) => endsOn >= startsOn)
  if (crossed.some(({ endsOn }) => endsOn > timetable.endsOn)) throw new LessonsAfterwards()
  const replaced = crossed.map((former) => ({
    timetable: former,
    endsOn: former.startsOn < startsOn ? dayBefore(startsOn) : null,
  }))
  return { startsOn, replaced }
}

const listKept = ({ upcoming }: OccurrencePlan) =>
  upcoming.filter((one): one is StoredOccurrence => 'id' in one && isChanged(one))

/**
 * Tells which changes made by hand no longer fit with the other lessons of their
 * day.
 */
async function findTroubles(plan: OccurrencePlan, client: QueryClientContract) {
  const { upcoming } = plan
  const changed = listKept(plan).filter(({ isCancelled }) => !isCancelled)
  if (changed.length === 0) return []
  const days = new Set(changed.map(({ heldOn }) => heldOn))
  const others = upcoming.filter(({ heldOn }) => days.has(heldOn))
  const groupIds = [...new Set(others.flatMap((one) => one.groupIds))]
  const enrolments = await Enrolment.query({ client }).whereIn('groupId', groupIds)
  const pupilsOf = (ids: string[], day: string) =>
    enrolments
      .filter(({ groupId }) => ids.includes(groupId))
      .filter(({ startsOn, endsOn }) => startsOn <= day && (endsOn === null || endsOn >= day))
      .map(({ pupilId }) => pupilId)
  const sharesPupils = (first: string[], second: string[], day: string) => {
    if (first.some((id) => second.includes(id))) return true
    const known = new Set(pupilsOf(first, day))
    return pupilsOf(second, day).some((id) => known.has(id))
  }
  return changed.flatMap((one) => {
    const codes = others.flatMap((other: PlannedOccurrence) =>
      other === one ? [] : findClashes(one, other, sharesPupils)
    )
    return codes.length > 0 ? [{ ...describeChange(one), codes: [...new Set(codes)] }] : []
  })
}

/**
 * Without letters, a lesson of the weeks A would never take place.
 */
async function checkWeeks(timetable: Timetable, startsOn: string, client: QueryClientContract) {
  const { closures, letters } = await loadCalendar(timetable.schoolYearId, client)
  const period = { startsOn, endsOn: timetable.endsOn }
  const isMissing = listWeeks(period, closures, [], letters).some(
    ({ isOpen, kind }) => isOpen && kind === null
  )
  if (isMissing) throw new WeeksMissing()
}

/**
 * The versions of the lessons and of their courses, and the calendar.
 */
async function describeSources(timetable: Timetable, client: QueryClientContract) {
  const { schoolYearId } = timetable
  const lessons = await Lesson.query({ client }).where('timetableId', timetable.id).orderBy('id')
  const courses = await Course.query({ client }).where({ schoolYearId }).orderBy('id')
  const { closures, letters } = await loadCalendar(schoolYearId, client)
  return [
    lessons.map(({ id, version }) => [id, version]),
    courses.map(({ id, version }) => [id, version]),
    closures.map(({ startsOn, endsOn }) => `${startsOn} ${endsOn}`).toSorted(),
    [...letters].map((letter) => letter.join(' ')).toSorted(),
  ]
}

/**
 * Says everything that a person has to know before a draft is published. The
 * digest changes as soon as one of these things does, or anything that decides
 * when and for whom the lessons take place.
 */
async function prepare(timetable: Timetable, client: QueryClientContract) {
  if (timetable.state !== 'draft') throw new NotDraft()
  const { startsOn, replaced } = await listReplaced(timetable, client)
  const { board } = await loadBoard(timetable.id, client)
  const lessons = [...board.lessons.values()]
  const hasLetters = lessons.some(({ placement }) => placement && placement.weeks !== 3)
  if (hasLetters) await checkWeeks(timetable, startsOn, client)

  const agreements = await ConflictAgreement.query({ client })
    .where('timetableId', timetable.id)
    .preload('author')
  const accepted = new Map(
    agreements.map((one) => [
      keyOf(describeAgreement(one)),
      { id: one.id, acceptedBy: describeName(one.author), acceptedAt: one.acceptedAt.toISO()! },
    ])
  )
  const kept = replaced.flatMap(({ timetable: former, endsOn }) =>
    endsOn ? [{ id: former.id, startsOn: former.startsOn, endsOn }] : []
  )
  const crossedIds = new Set(replaced.map(({ timetable: former }) => former.id))
  const others = await Timetable.query({ client })
    .where({ schoolYearId: timetable.schoolYearId, state: 'published' })
    .whereNotIn('id', [...crossedIds])
  const { id, endsOn } = timetable
  const plan = await preparePlan(
    timetable.schoolYearId,
    [{ id, startsOn, endsOn }, ...kept, ...others],
    client
  )
  const former = replaced.at(0)?.timetable
  const report = {
    startsOn,
    endsOn,
    differences: former ? await compareTimetables(former, { id, startsOn, endsOn }, client) : null,
    replaced: replaced.map(({ timetable: { id: formerId, name }, endsOn: last }) => ({
      id: formerId,
      name,
      endsOn: last,
    })),
    unplacedIds: lessons.filter(({ placement }) => !placement).map((lesson) => lesson.id),
    issues: board
      .check()
      .map((issue) => ({ ...issue, agreement: accepted.get(keyOf(issue)) ?? null })),
    keptChanges: listKept(plan).map(describeChange),
    lostChanges: plan.lost.map(describeChange),
    troubledChanges: await findTroubles(plan, client),
  }
  const seen = [report, await describeSources(timetable, client)]
  const digest = createHash('sha256').update(JSON.stringify(seen)).digest('hex')
  return { report: { ...report, digest }, plan, replaced }
}

export async function checkPublication(id: string, client: QueryClientContract) {
  const timetable = await Timetable.find(id, { client })
  if (!timetable) throw new StructureNotFound()
  const { report } = await prepare(timetable, client)
  return report
}

/**
 * Publishes a draft that somebody has just checked: its lessons become real ones,
 * from now on. What has begun stays as it was.
 */
export async function publish(
  id: string,
  { digest, authorId }: { digest: string; authorId: string },
  trx: TransactionClientContract
) {
  const { timetable } = await lockDraft(id, trx)
  const { report, plan, replaced } = await prepare(timetable, trx)
  if (report.digest !== digest) throw new ChangedMeanwhile()
  if (report.issues.some(({ level, agreement }) => level === 'conflict' && !agreement))
    throw new ConflictsLeft()

  for (const { timetable: former, endsOn } of replaced) {
    const version = former.version + 1
    former.useTransaction(trx)
    if (endsOn) await former.merge({ endsOn, version }).save()
    else await former.merge({ state: 'archived', version }).save()
  }
  await timetable
    .merge({
      startsOn: report.startsOn,
      state: 'published',
      version: timetable.version + 1,
      publishedBy: authorId,
      publishedAt: DateTime.now(),
    })
    .save()
  const known = new Set(plan.updated.map((one) => one.id))
  const erased = plan.lost.filter((one) => !known.has(one.id))
  await writePlan({ ...plan, removed: [...plan.removed, ...erased] }, timetable.schoolYearId, trx)
}

/**
 * Notes who accepts conflicts of a draft, one by one. Only those that exist can
 * be accepted.
 */
export async function acceptConflicts(
  id: string,
  conflicts: Conflict[],
  authorId: string,
  trx: TransactionClientContract
) {
  await lockDraft(id, trx)
  const { board } = await loadBoard(id, trx)
  const present = board.check().filter(({ level }) => level === 'conflict')
  const known = new Set(present.map(keyOf))
  if (conflicts.some((conflict) => !known.has(keyOf(conflict)))) throw new ReferenceNotFound()

  const former = await ConflictAgreement.query({ client: trx }).where('timetableId', id)
  const done = new Set(former.map((one) => keyOf(describeAgreement(one))))
  const rows = [...new Map(conflicts.map((one) => [keyOf(one), one]))]
    .filter(([key]) => !done.has(key))
    .map(([, { code, targetId, lessonIds }]) => {
      const [lessonId, otherLessonId] = lessonIds.toSorted()
      return {
        timetableId: id,
        code,
        targetId,
        lessonId,
        otherLessonId,
        acceptedBy: authorId,
        acceptedAt: DateTime.now(),
      }
    })
  await ConflictAgreement.createMany(rows, { client: trx })
}
