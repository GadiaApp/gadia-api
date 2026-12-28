import { createHash } from 'node:crypto'
import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Noted, PupilEntry, Sending, SendingOutcome } from '#contracts/attendance'
import type { Grant } from '#contracts/rights'
import {
  AttendanceInvalid,
  LessonNotBegun,
  RollCallFinished,
  RollCallOtherDay,
  RollCallPartial,
  SendingKnown,
} from '#exceptions/attendance_exceptions'
import { LessonCancelled, LessonNotFound } from '#exceptions/day_exceptions'
import { OwnFamily } from '#exceptions/management_exceptions'
import { PupilNotFound } from '#exceptions/rights_exceptions'
import Attendance from '#models/attendance'
import AttendanceChange from '#models/attendance_change'
import Occurrence from '#models/occurrence'
import RollCall from '#models/roll_call'
import RollCallSubmission from '#models/roll_call_submission'
import { refreshAbsences } from '#services/absences/refresh'
import { schoolTime, today } from '#services/calendar'
import { hasBegun } from '#services/occurrences/plan'
import type { Rights } from '#services/rights_service'
import { lateReachOf, reachOf, type Reach } from '#services/roll_calls/reach'

interface Opened {
  lesson: Occurrence
  reach: Reach

  /**
   * The list was made on the day of the lesson, and comes after it
   */
  isLate: boolean
}

export function describeNoted(row: Attendance): Noted {
  const { state, lateMinutes, exitTo, exitMinute, returnMinute } = row
  return {
    state,
    lateMinutes,
    exit: exitTo && { to: exitTo, minute: exitMinute!, returnMinute },
  }
}

const columnsOf = ({ state, lateMinutes, exit }: Noted) => ({
  state,
  lateMinutes,
  exitTo: exit?.to ?? null,
  exitMinute: exit?.minute ?? null,
  returnMinute: exit?.returnMinute ?? null,
})

const isSame = (one: Noted, other: Noted) =>
  JSON.stringify(columnsOf(one)) === JSON.stringify(columnsOf(other))

const isOfDay = ({ deviceTime }: Sending, { heldOn }: Occurrence) =>
  today(undefined, DateTime.fromISO(deviceTime)) === heldOn

/**
 * Every change of pupils takes them in this order: two of them wait for each other, and
 * never block each other.
 */
const inOrder = (entries: PupilEntry[]) =>
  entries.toSorted((one, other) => (one.pupilId < other.pupilId ? -1 : 1))

/**
 * What a sending says, whatever the order of its pupils
 */
function digestOf(kind: 'list' | 'pupil', entries: PupilEntry[]) {
  const content = entries.map((one) => [one.pupilId, one.seen, columnsOf(one)])
  return createHash('sha256')
    .update(JSON.stringify([kind, content]))
    .digest('hex')
}

/**
 * A delay lasts at most the whole lesson, and somebody absent does not go out of it.
 */
function check({ state, lateMinutes, exit }: Noted, { startMinute, endMinute }: Occurrence) {
  const isWithin = (minute: number, from: number) => from <= minute && minute <= endMinute
  const isLateRight =
    state === 'late'
      ? lateMinutes !== null && lateMinutes > 0 && lateMinutes <= endMinute - startMinute
      : lateMinutes === null
  const isExitRight =
    exit === null ||
    (state !== 'absent' &&
      isWithin(exit.minute, startMinute) &&
      (exit.returnMinute === null || isWithin(exit.returnMinute, exit.minute)))
  if (!isLateRight || !isExitRight) throw new AttendanceInvalid()
}

/**
 * Writes who is there in a lesson. The pupils are merged one by one: what somebody else has
 * noted since the person has read the list stays, and both are remembered.
 */
export default class RollCallWriter {
  /**
   * The rights that were used
   */
  grants: Grant[] = []

  constructor(
    private rights: Rights,
    private trx: TransactionClientContract
  ) {}

  /**
   * Finishes the roll call, or corrects one that is finished. A pupil who is not sent, because
   * they came after the list was read, stays without a line: nobody is present by mistake.
   */
  async finish(lessonId: string, sending: Sending, sent: PupilEntry[]): Promise<SendingOutcome> {
    const { lesson, reach, isLate } = await this.open(lessonId, sending)
    const entries = inOrder(sent)
    const digest = digestOf('list', entries)
    const known = await this.findSending(sending.id, lessonId, digest)
    if (known) return known
    this.checkOpen(lesson)
    for (const entry of entries) check(entry, lesson)

    const call = await this.findCall(lessonId)
    const isFirst = call.finishedAt === null
    if (isLate) this.checkLate(lesson, call, sending)
    if (isFirst && !reach.isWhole) throw new RollCallPartial()
    const { personId } = this.rights
    if (isFirst) await call.merge({ finishedAt: DateTime.now(), finishedBy: personId }).save()

    const isMine = ({ pupilId }: PupilEntry) =>
      reach.pupils.has(pupilId) && !reach.relatives.has(pupilId)
    const list = { reach, isFirst, isLate }
    const kept = await this.merge(lesson, call, entries.filter(isMine), list)
    const ignored = entries.filter((entry) => !isMine(entry)).map(({ pupilId }) => pupilId)
    return this.remember({ ...sending, digest }, call, { kept, ignored })
  }

  /**
   * Notes one pupil, before or after the end of the roll call: a late arrival at the office
   * of the school life, or a return.
   */
  async note(lessonId: string, sending: Sending, entry: PupilEntry): Promise<SendingOutcome> {
    const { lesson, reach } = await this.open(lessonId)
    if (!reach.pupils.has(entry.pupilId)) throw new PupilNotFound()
    if (reach.relatives.has(entry.pupilId)) throw new OwnFamily(entry.pupilId)
    const digest = digestOf('pupil', [entry])
    const known = await this.findSending(sending.id, lessonId, digest)
    if (known) return known
    this.checkOpen(lesson)
    check(entry, lesson)
    const call = await this.findCall(lessonId)
    const kept = await this.merge(lesson, call, [entry], { reach, isFirst: false, isLate: false })
    return this.remember({ ...sending, digest }, call, { kept, ignored: [] })
  }

  /**
   * Two people who call the same lesson wait for each other. Those who call other lessons do
   * not, but all wait for the end of a change of the timetable, which locks the year: it
   * would not know that the pupils have just been called.
   *
   * With a list, the teacher of a past lesson is let in to send the one that they made on the
   * day, when no other right gives them the whole lesson.
   */
  private async open(lessonId: string, list?: Sending): Promise<Opened> {
    await this.trx.rawQuery(
      `select from school_years
       where id = (select school_year_id from occurrences where id = ?) for key share`,
      [lessonId]
    )
    const lesson = await Occurrence.query({ client: this.trx })
      .where('id', lessonId)
      .forUpdate()
      .first()
    if (!lesson) throw new LessonNotFound()
    await lesson.load('teachers')
    const usual = await reachOf(lesson, this.rights, this.trx)
    const call = await RollCall.findBy({ occurrenceId: lessonId }, { client: this.trx })
    const isCorrection =
      !!call?.finishedAt && !(list && this.isLateAuthor(lesson, call) && isOfDay(list, lesson))
    const isEnough = usual && (usual.isWhole || isCorrection)
    const late = isEnough || !list ? null : await lateReachOf(lesson, this.rights, this.trx)
    const reach = late ?? usual
    if (!reach) throw new LessonNotFound()
    this.grants = reach.grants
    return { lesson, reach, isLate: !!late }
  }

  /** The person has finished this roll call after its day */
  private isLateAuthor({ heldOn }: Occurrence, { finishedAt, finishedBy }: RollCall) {
    const wasLate = finishedAt !== null && today(undefined, finishedAt) > heldOn
    return wasLate && finishedBy === this.rights.personId
  }

  private checkOpen(lesson: Occurrence) {
    if (lesson.isCancelled) throw new LessonCancelled()
    if (!hasBegun(lesson, schoolTime())) throw new LessonNotBegun()
  }

  /**
   * After the day of the lesson comes the first list, then only the corrections that its author
   * made on the same day: when the list itself was late, they waited with it.
   */
  private checkLate(lesson: Occurrence, call: RollCall, list: Sending) {
    if (call.finishedAt !== null && !this.isLateAuthor(lesson, call)) throw new RollCallFinished()
    if (!isOfDay(list, lesson)) throw new RollCallOtherDay()
  }

  private async findSending(id: string, lessonId: string, digest: string) {
    const sent = await RollCallSubmission.find(id, { client: this.trx })
    if (!sent) return null
    const call = await RollCall.findOrFail(sent.rollCallId, { client: this.trx })
    const isSameSending =
      call.occurrenceId === lessonId &&
      sent.authorId === this.rights.personId &&
      sent.digest === digest
    if (!isSameSending) throw new SendingKnown()
    return sent.outcome
  }

  private async findCall(occurrenceId: string) {
    const options = { client: this.trx }
    return (
      (await RollCall.findBy({ occurrenceId }, options)) ??
      (await RollCall.create({ occurrenceId, finishedAt: null, finishedBy: null }, options))
    )
  }

  /**
   * Returns the pupils whose former note stays. The first list of a roll call is not a change,
   * but what comes before or after it is. A late list only replaces what its author has noted,
   * whatever version it claims to have seen.
   */
  private async merge(
    lesson: Occurrence,
    call: RollCall,
    entries: PupilEntry[],
    { reach, isFirst, isLate }: { reach: Reach; isFirst: boolean; isLate: boolean }
  ) {
    const options = { client: this.trx }
    const rows = await Attendance.query(options)
      .where('rollCallId', call.id)
      .whereIn(
        'pupilId',
        entries.map(({ pupilId }) => pupilId)
      )
    const former = new Map(rows.map((row) => [row.pupilId, row]))
    const { personId: authorId } = this.rights
    const created = await Attendance.createMany(
      entries
        .filter(({ pupilId }) => !former.has(pupilId))
        .map((entry) => ({
          rollCallId: call.id,
          pupilId: entry.pupilId,
          ...columnsOf(entry),
          ...this.signatureOf(entry, reach),
          version: 1,
        })),
      options
    )
    const changes: Partial<AttendanceChange>[] = isFirst
      ? []
      : created.map((row) => ({
          ...{ attendanceId: row.id, authorId, isApplied: true },
          before: null,
          after: describeNoted(row),
        }))
    const kept: string[] = []
    for (const entry of entries) {
      const row = former.get(entry.pupilId)
      if (!row) continue
      const { pupilId: _pupil, seen, ...after } = entry
      const before = describeNoted(row)
      if (isSame(before, after)) continue
      const isAllowed = !isLate || (!isFirst && row.notedBy === authorId)
      const isApplied = isAllowed && seen === row.version
      changes.push({ attendanceId: row.id, authorId, before, after, isApplied })
      if (!isApplied) {
        kept.push(entry.pupilId)
        continue
      }
      const signature = this.signatureOf(entry, reach)
      await row.merge({ ...columnsOf(entry), ...signature, version: row.version + 1 }).save()
    }
    await AttendanceChange.createMany(changes, options)
    await refreshAbsences(
      entries.map(({ pupilId }) => pupilId),
      lesson.heldOn,
      this.trx
    )
    return kept
  }

  private signatureOf({ pupilId }: PupilEntry, reach: Reach) {
    const { grant } = reach.pupils.get(pupilId)!
    return {
      notedBy: this.rights.personId,
      isFromSchool: grant.scope.kind === 'school',
    }
  }

  private async remember(
    { id, deviceTime, digest }: Sending & { digest: string },
    call: RollCall,
    outcome: SendingOutcome
  ) {
    await RollCallSubmission.create(
      {
        id,
        rollCallId: call.id,
        authorId: this.rights.personId,
        deviceTime: DateTime.fromISO(deviceTime),
        digest,
        outcome,
      },
      { client: this.trx }
    )
    return outcome
  }
}
