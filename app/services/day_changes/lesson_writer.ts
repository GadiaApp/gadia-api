import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Author } from '#contracts/logs'
import { type Grant, isWorkRole } from '#contracts/rights'
import { LessonCalled } from '#exceptions/attendance_exceptions'
import {
  LessonBegun,
  LessonCancelled,
  LessonClash,
  LessonNotFound,
} from '#exceptions/day_exceptions'
import {
  ChangedMeanwhile,
  LastingGain,
  ReferenceNotFound,
  TeacherRefused,
} from '#exceptions/structure_exceptions'
import RollCall from '#models/roll_call'
import Occurrence from '#models/occurrence'
import Room from '#models/room'
import type Subject from '#models/subject'
import { schoolTime } from '#services/calendar'
import { findBlocked } from '#services/day_changes/coming_back'
import type { Moment } from '#services/day_changes/period'
import { canCorrectPast, grantsOver, usedGrants } from '#services/day_changes/reach'
import DaySnapshot, { type DayClash } from '#services/day_changes/snapshot'
import { nextMorning } from '#services/disconnection'
import { isLent } from '#services/lasting_gain'
import { holdBack, showWaiting } from '#services/occurrences/hold_back'
import { loadVersions } from '#services/occurrences/load'
import { hasBegun, type TypicalLesson } from '#services/occurrences/plan'
import PersonScope from '#services/person_scope'
import type { Rights } from '#services/rights_service'
import { rolesOfAll } from '#services/role_service'
import { lockOpenYear } from '#services/school_calendar'
import SecurityLog from '#services/security_log'
import { lockRow } from '#services/structure_change'

export interface Choice {
  id: string

  /**
   * The one that the person has seen
   */
  version: number
  isUrgent: boolean
}

export const TEACHERS: DayClash[] = ['teacher_busy', 'teacher_away']
export const ROOMS: DayClash[] = ['room_busy']

export const idsOf = (rows: { id: string }[]) => rows.map(({ id }) => id)

export const overlaps = (one: Moment, other: Moment) =>
  one.heldOn === other.heldOn &&
  one.startMinute < other.endMinute &&
  other.startMinute < one.endMinute

/**
 * Reads the lesson of the typical week that a real one follows. An extra lesson has none.
 */
export async function findTypical(
  { timetableId, courseId, lessonId }: Occurrence,
  client: TransactionClientContract
): Promise<TypicalLesson | undefined> {
  if (!timetableId || !courseId) return undefined
  const period = { id: timetableId, startsOn: '', endsOn: '' }
  const [version] = await loadVersions([period], client, [courseId])
  return version.lessons.find(({ id }) => id === lessonId)
}

/**
 * What every change of a real lesson needs: the lock and the rights, the refusals, and the way it
 * is written. Every change locks the year first, as a publication does.
 */
export default abstract class LessonWriter {
  /**
   * The rights that allowed the changes
   */
  readonly grants = new Set<Grant>()

  get used() {
    return [...this.grants]
  }

  /**
   * The same moment for everything that is written
   */
  protected morning = nextMorning()

  /**
   * Every lesson that was written: each has its line in the log
   */
  readonly changed = new Set<string>()

  constructor(
    protected rights: Rights,
    protected author: Author,
    protected trx: TransactionClientContract
  ) {}

  /**
   * Locks a lesson that this person can change, as they have seen it.
   */
  protected async open({ id, version }: Choice) {
    const found = await Occurrence.find(id, { client: this.trx })
    if (!found) throw new LessonNotFound()
    await lockOpenYear(found.schoolYearId, this.trx)
    const lesson = await lockRow(Occurrence, id, this.trx)
    await lesson.load((loader) =>
      loader.load('groups').load('teachers').load('rooms').load('replacedTeachers').load('subject')
    )
    const grants = grantsOver(this.rights, lesson.groups)
    if (grants.length === 0) throw new LessonNotFound()
    for (const grant of usedGrants(grants)) this.grants.add(grant)
    if (lesson.version !== version) throw new ChangedMeanwhile()
    this.refuseBegun(lesson, grants)
    return { lesson, grants }
  }

  protected refuseBegun(moment: { heldOn: string; startMinute: number }, grants: Grant[]) {
    if (hasBegun(moment, schoolTime()) && !canCorrectPast(grants)) throw new LessonBegun()
  }

  /**
   * Who was there is only true for the hour and the pupils of the roll call.
   */
  protected async refuseCalled({ id }: Occurrence) {
    const called = await RollCall.query({ client: this.trx }).where('occurrenceId', id).first()
    if (called) throw new LessonCalled()
  }

  protected refuseCancelled({ isCancelled }: Occurrence) {
    if (isCancelled) throw new LessonCancelled()
  }

  /**
   * Checks only what the change touches: the rest was already accepted.
   */
  protected async checkFree(
    lesson: Occurrence,
    change: { teacherIds?: string[]; roomIds?: string[] },
    codes: DayClash[]
  ) {
    const { heldOn, startMinute, endMinute } = lesson
    const days = { from: heldOn, to: heldOn }
    const snapshot = await DaySnapshot.load(lesson.schoolYearId, days, this.trx)
    const former = idsOf(lesson.teachers)
    const added = change.teacherIds?.filter((id) => !former.includes(id)) ?? []
    const candidate = { heldOn, startMinute, endMinute, groupIds: [] }
    const clashes = snapshot
      .check({ ...candidate, teacherIds: added, roomIds: change.roomIds ?? [] }, [lesson.id])
      .filter((code) => codes.includes(code))
    if (clashes.length > 0) throw new LessonClash(clashes)
  }

  protected async checkRooms(ids: string[]) {
    const rooms = await Room.query({ client: this.trx }).whereIn('id', ids).where('isActive', true)
    if (rooms.length < ids.length) throw new ReferenceNotFound()
  }

  /**
   * The substitute sees the pupils on that day: it is a teacher, and nobody opens
   * them to oneself with a lent right only, nor to one's own family. What is not taught, such as a
   * meeting, can be given by anybody at work: only the role of a teacher opens the pupils.
   */
  protected async checkSubstitute(
    teacherId: string,
    day: string,
    grants: Grant[],
    { isGeneric }: Pick<Subject, 'isGeneric'>
  ) {
    const found = await rolesOfAll([teacherId], day, this.trx)
    const roles = found.get(teacherId) ?? []
    if (!roles.includes('teacher')) {
      if (isGeneric && roles.some(isWorkRole)) return
      throw new TeacherRefused()
    }
    if (teacherId !== this.rights.personId) {
      await new PersonScope(this.rights, this.trx).refuseFamily(teacherId)
    } else if (grants.every(isLent)) throw new LastingGain()
  }

  /**
   * Takes back the pupils of the other lessons that were added to this one.
   */
  protected async leaveOthers(lesson: Occurrence) {
    const typical = await findTypical(lesson, this.trx)
    if (!typical) return
    lesson.hasOwnGroups = false
    await this.writeGroups(lesson, typical.groupIds)
  }

  protected async writeGroups(lesson: Occurrence, groupIds: string[]) {
    const year = { school_year_id: lesson.schoolYearId }
    const links = Object.fromEntries(groupIds.map((id) => [id, year]))
    await lesson.related('groups').sync(links, true, this.trx)
  }

  /**
   * Gives their own lesson back to the pupils who came to this one instead. It runs once this one
   * is written. Those that cannot come back stay cancelled, and are returned.
   */
  protected async giveBack(
    { id, schoolYearId }: Occurrence,
    choice: Choice,
    isLeft: (one: Occurrence) => boolean = () => true
  ) {
    const replaced = await Occurrence.query({ client: this.trx })
      .where({ replacedById: id })
      .orderBy('heldOn')
      .preload('teachers')
      .preload('groups')
      .preload('rooms')
    const lessons = replaced.filter((one) => isLeft(one) && !hasBegun(one, schoolTime()))
    if (lessons.length === 0) return []
    const days = { from: lessons[0].heldOn, to: lessons.at(-1)!.heldOn }
    const snapshot = await DaySnapshot.load(schoolYearId, days, this.trx)
    const blocked = idsOf(findBlocked(lessons, snapshot))
    for (const lesson of lessons) {
      const own = { ...choice, id: lesson.id }
      await this.hold(own)
      lesson.merge({ isCancelled: blocked.includes(lesson.id), replacedById: null })
      await this.save(lesson, own)
    }
    return blocked
  }

  /**
   * An extra lesson that goes to another time leaves those that it replaced. A lesson that has the
   * pupils of another one keeps them.
   */
  protected async leavePlace(lesson: Occurrence, choice: Choice) {
    if (!lesson.isExtra) return []
    return this.giveBack(lesson, choice, (one) => !overlaps(one, lesson))
  }

  protected shownAt({ isUrgent }: Choice) {
    return isUrgent ? null : this.morning
  }

  protected hold(choice: Choice) {
    return holdBack([choice.id], this.shownAt(choice), this.trx)
  }

  protected async save(lesson: Occurrence, choice: Choice) {
    await lesson
      .merge({
        changedBy: this.rights.personId,
        changedAt: DateTime.now(),
        shownAt: this.shownAt(choice),
        version: lesson.version + 1,
      })
      .save()
    this.changed.add(lesson.id)
    if (choice.isUrgent) await showWaiting([lesson.id], this.trx)
  }

  /**
   * For what is not a change: it shows at once, and what waits for the morning still does.
   */
  protected async saveQuietly(lesson: Occurrence) {
    await lesson.merge({ version: lesson.version + 1 }).save()
    this.changed.add(lesson.id)
  }

  protected async note(personId: string, { subject, groups, heldOn }: Occurrence) {
    const names = groups.map(({ name }) => name).toSorted()
    const detail = [subject.name, names.join(', '), heldOn].join(' | ')
    const event = { kind: 'substitute_named', personId, detail, ...this.author } as const
    await new SecurityLog().record(event, this.trx)
  }
}
