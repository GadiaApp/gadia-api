import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Author } from '#contracts/logs'
import type { Grant } from '#contracts/rights'
import { LessonCalled } from '#exceptions/attendance_exceptions'
import {
  LessonBegun,
  LessonCancelled,
  LessonClash,
  LessonNotFound,
  NothingToRestore,
} from '#exceptions/day_exceptions'
import {
  ChangedMeanwhile,
  LastingGain,
  ReferenceNotFound,
  TeacherRefused,
} from '#exceptions/structure_exceptions'
import { InvalidPlace } from '#exceptions/timetable_exceptions'
import Lesson from '#models/lesson'
import RollCall from '#models/roll_call'
import Occurrence from '#models/occurrence'
import Room from '#models/room'
import { schoolTime } from '#services/calendar'
import { grantsOver, usedGrants } from '#services/day_changes/reach'
import DaySnapshot, { type DayClash } from '#services/day_changes/snapshot'
import { nextMorning } from '#services/disconnection'
import { isLent } from '#services/lasting_gain'
import { findClashes } from '#services/occurrences/clashes'
import { holdBack, showWaiting } from '#services/occurrences/hold_back'
import { loadCalendar, loadVersions } from '#services/occurrences/load'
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

export interface NewPlace {
  day: string
  startMinute: number

  /**
   * Missing to keep the same ones
   */
  roomIds?: string[]
}

const TEACHERS: DayClash[] = ['teacher_busy', 'teacher_away']
const ROOMS: DayClash[] = ['room_busy']

const idsOf = (rows: { id: string }[]) => rows.map(({ id }) => id)

/**
 * Reads the lesson of the typical week that a real one follows.
 */
export async function findTypical(
  { timetableId, courseId, lessonId }: Occurrence,
  client: TransactionClientContract
): Promise<TypicalLesson | undefined> {
  const period = { id: timetableId, startsOn: '', endsOn: '' }
  const [version] = await loadVersions([period], client, [courseId])
  return version.lessons.find(({ id }) => id === lessonId)
}

/**
 * Changes the real lessons one by one. It checks what somebody has decided: it
 * never looks for a solution. Every change locks the year first, as a
 * publication does.
 */
export default class LessonChanges {
  /**
   * The rights that allowed the changes
   */
  readonly grants = new Set<Grant>()

  /**
   * The same moment for everything that is written
   */
  private morning = nextMorning()

  constructor(
    private rights: Rights,
    private author: Author,
    private trx: TransactionClientContract
  ) {}

  /**
   * Gives the lesson to another teacher. "absentId" is the one who leaves it,
   * and is missing when the lesson has nobody.
   */
  async substitute(choice: Choice, teacherId: string, absentId: string | null) {
    const { lesson, grants } = await this.open(choice)
    this.refuseCancelled(lesson)
    const current = idsOf(lesson.teachers)
    const isKnown = absentId === null ? current.length === 0 : current.includes(absentId)
    if (!isKnown || current.includes(teacherId)) throw new ReferenceNotFound()
    await this.checkSubstitute(teacherId, lesson.heldOn, grants)
    const teacherIds = [...current.filter((id) => id !== absentId), teacherId]
    await this.checkFree(lesson, { teacherIds }, TEACHERS)

    const typical = await findTypical(lesson, this.trx)
    const usual = typical?.teachersOn(lesson.heldOn) ?? []
    const gone = new Set(idsOf(lesson.replacedTeachers))
    if (absentId !== null && usual.includes(absentId)) gone.add(absentId)
    gone.delete(teacherId)
    await this.hold(choice)
    lesson.hasOwnTeachers = gone.size > 0 || !usual.includes(teacherId)
    await lesson.related('teachers').sync(teacherIds, true, this.trx)
    await lesson.related('replacedTeachers').sync([...gone], true, this.trx)
    await this.save(lesson, choice)
    await this.note(teacherId, lesson)
  }

  async cancel(choice: Choice) {
    const { lesson } = await this.open(choice)
    await this.refuseCalled(lesson)
    this.refuseCancelled(lesson)
    await this.hold(choice)
    lesson.isCancelled = true
    await this.save(lesson, choice)
  }

  async changeRooms(choice: Choice, roomIds: string[]) {
    const { lesson } = await this.open(choice)
    this.refuseCancelled(lesson)
    await this.checkRooms(roomIds)
    await this.checkFree(lesson, { roomIds }, ROOMS)
    await this.hold(choice)
    lesson.hasOwnRooms = true
    await lesson.related('rooms').sync(roomIds, true, this.trx)
    await this.save(lesson, choice)
  }

  async move(choice: Choice, place: NewPlace) {
    const { lesson, grants } = await this.open(choice)
    await this.refuseCalled(lesson)
    this.refuseCancelled(lesson)
    if (place.roomIds) await this.checkRooms(place.roomIds)
    await this.hold(choice)
    const substitutes = await this.putAt(lesson, place, [lesson.id], grants)
    await this.save(lesson, choice)
    for (const teacherId of substitutes) await this.note(teacherId, lesson)
  }

  /**
   * Moves several lessons, all of them or none. They leave their places at the same
   * time, and are then checked with each other.
   */
  async moveAll(moves: { choice: Choice; place: NewPlace }[]) {
    const ids = moves.map(({ choice }) => choice.id)
    const opened = []
    for (const { choice, place } of moves) {
      const { lesson, grants } = await this.open(choice)
      await this.refuseCalled(lesson)
      this.refuseCancelled(lesson)
      if (lesson.schoolYearId !== opened[0]?.lesson.schoolYearId && opened.length > 0)
        throw new InvalidPlace()
      if (place.roomIds) await this.checkRooms(place.roomIds)
      opened.push({ lesson, grants, choice, place })
    }
    await holdBack(ids, this.shownAt(moves[0].choice), this.trx)
    const substitutes = []
    for (const { lesson, place, grants } of opened)
      substitutes.push(await this.putAt(lesson, place, ids, grants))
    for (const { lesson, choice } of opened) await this.save(lesson, choice)
    await this.checkTogether(opened.map(({ lesson }) => lesson))
    for (const [index, { lesson }] of opened.entries())
      for (const teacherId of substitutes[index]) await this.note(teacherId, lesson)
  }

  /**
   * Reads again the lessons that have just moved, to compare them with each other.
   */
  private async checkTogether(lessons: Occurrence[]) {
    const [{ schoolYearId }] = lessons
    const ids = new Set(idsOf(lessons))
    for (const day of new Set(lessons.map(({ heldOn }) => heldOn))) {
      const snapshot = await DaySnapshot.load(schoolYearId, { from: day, to: day }, this.trx)
      const moved = snapshot.lessonsOn(day).filter(({ id }) => ids.has(id))
      const clashes = moved.flatMap((one, index) =>
        moved.slice(index + 1).flatMap((other) => findClashes(one, other, snapshot.sharesPupils))
      )
      if (clashes.length > 0) throw new LessonClash([...new Set(clashes)])
    }
  }

  /**
   * Two lessons take the time of each other, and keep their people and rooms.
   */
  async exchange(first: Choice, second: Choice) {
    if (first.id === second.id) throw new InvalidPlace()
    const { lesson: one, grants } = await this.open(first)
    const { lesson: other, grants: otherGrants } = await this.open(second)
    if (one.schoolYearId !== other.schoolYearId) throw new InvalidPlace()
    await this.refuseCalled(one)
    await this.refuseCalled(other)
    this.refuseCancelled(one)
    this.refuseCancelled(other)
    const ids = [one.id, other.id]
    const placeOf = ({ heldOn, startMinute }: Occurrence) => ({ day: heldOn, startMinute })
    const places = [placeOf(other), placeOf(one)]
    await holdBack(ids, this.shownAt(first), this.trx)
    const forOne = await this.putAt(one, places[0], ids, grants)
    const forOther = await this.putAt(other, places[1], ids, otherGrants)
    if (one.heldOn === other.heldOn && one.startMinute < other.endMinute) {
      if (other.startMinute < one.endMinute) throw new InvalidPlace()
    }
    await this.save(one, first)
    await this.save(other, { ...second, isUrgent: first.isUrgent })
    for (const teacherId of forOne) await this.note(teacherId, one)
    for (const teacherId of forOther) await this.note(teacherId, other)
  }

  /**
   * Goes back to the published timetable. The lesson of an absent teacher then
   * waits for a decision again.
   */
  async restore(choice: Choice) {
    const { lesson, snapshot, grants } = await this.open(choice)
    await this.refuseCalled(lesson)
    const typical = await findTypical(lesson, this.trx)
    const { plannedOn, plannedStartMinute, plannedEndMinute } = lesson
    const isThere =
      typical?.startMinute === plannedStartMinute &&
      typical.endMinute === plannedEndMinute &&
      typical.weekday === DateTime.fromISO(plannedOn).weekday &&
      snapshot.isOpen(plannedOn)
    if (!typical || !isThere) throw new NothingToRestore()
    const { letters } = await loadCalendar(lesson.schoolYearId, this.trx)
    const letter = letters.get(DateTime.fromISO(plannedOn).startOf('week').toISODate()!)
    if (typical.week !== null && typical.week !== letter) throw new NothingToRestore()
    const next = { heldOn: plannedOn, startMinute: plannedStartMinute, endMinute: plannedEndMinute }
    this.refuseBegun(next, grants)
    const { groupIds, roomIds } = typical
    const teacherIds = typical.teachersOn(plannedOn)
    const days = { from: plannedOn, to: plannedOn }
    const there = await DaySnapshot.load(lesson.schoolYearId, days, this.trx, groupIds)
    const clashes = there.checkReturn({ ...next, groupIds, roomIds, teacherIds }, lesson.id)
    if (clashes.length > 0) throw new LessonClash(clashes)

    await this.hold(choice)
    lesson.merge({
      ...next,
      isMoved: false,
      isCancelled: false,
      hasOwnTeachers: false,
      hasOwnGroups: false,
      hasOwnRooms: false,
      groupAbsenceId: null,
    })
    const year = { school_year_id: lesson.schoolYearId }
    await lesson.related('teachers').sync(teacherIds, true, this.trx)
    await lesson.related('replacedTeachers').sync([], true, this.trx)
    await lesson.related('rooms').sync(roomIds, true, this.trx)
    const groups = Object.fromEntries(groupIds.map((id) => [id, year]))
    await lesson.related('groups').sync(groups, true, this.trx)
    await this.save(lesson, choice)
  }

  /**
   * Locks a lesson that this person can change, as they have seen it.
   */
  private async open({ id, version }: Choice) {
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
    const days = { from: lesson.plannedOn, to: lesson.plannedOn }
    const snapshot = await DaySnapshot.load(lesson.schoolYearId, days, this.trx)
    return { lesson, snapshot, grants }
  }

  /**
   * Only the management corrects the past, and not with a loan.
   */
  private refuseBegun(moment: { heldOn: string; startMinute: number }, grants: Grant[]) {
    const isManager = grants.some((grant) => grant.role === 'management' && !isLent(grant))
    if (hasBegun(moment, schoolTime()) && !isManager) throw new LessonBegun()
  }

  /**
   * Who was there is only true for the hour and the pupils of the roll call.
   */
  private async refuseCalled({ id }: Occurrence) {
    const called = await RollCall.query({ client: this.trx }).where('occurrenceId', id).first()
    if (called) throw new LessonCalled()
  }

  private refuseCancelled({ isCancelled }: Occurrence) {
    if (isCancelled) throw new LessonCancelled()
  }

  /**
   * Returns the substitutes who come on another day: they see the pupils then.
   */
  private async putAt(
    lesson: Occurrence,
    { day, startMinute, roomIds }: NewPlace,
    ignored: string[],
    grants: Grant[]
  ) {
    const { slotCount } = await Lesson.findOrFail(lesson.lessonId, { client: this.trx })
    const groupIds = idsOf(lesson.groups)
    const days = { from: day, to: day }
    const snapshot = await DaySnapshot.load(lesson.schoolYearId, days, this.trx, groupIds)
    const { weekday } = DateTime.fromISO(day)
    const endMinute = snapshot.grid.endOf(weekday, startMinute, slotCount)
    if (endMinute === null || !snapshot.isOpen(day)) throw new InvalidPlace()
    this.refuseBegun({ heldOn: day, startMinute }, grants)

    const typical = await findTypical(lesson, this.trx)
    const usual = typical?.teachersOn(day)
    const present = idsOf(lesson.teachers)
    const teacherIds = lesson.hasOwnTeachers ? present : (usual ?? present)
    const isCarried = lesson.hasOwnTeachers && day !== lesson.heldOn
    const substitutes = isCarried ? present.filter((id) => !usual?.includes(id)) : []
    for (const id of substitutes) await this.checkSubstitute(id, day, grants)
    const next = { heldOn: day, startMinute, endMinute }
    const clashes = snapshot.check(
      { ...next, teacherIds, groupIds, roomIds: roomIds ?? idsOf(lesson.rooms) },
      ignored
    )
    if (clashes.length > 0) throw new LessonClash(clashes)
    const isBack =
      day === lesson.plannedOn &&
      startMinute === lesson.plannedStartMinute &&
      endMinute === lesson.plannedEndMinute
    lesson.merge({ ...next, isMoved: !isBack })
    await lesson.related('teachers').sync(teacherIds, true, this.trx)
    if (roomIds) {
      lesson.hasOwnRooms = true
      await lesson.related('rooms').sync(roomIds, true, this.trx)
    }
    return substitutes
  }

  /**
   * Checks only what the change touches: the rest was already accepted.
   */
  private async checkFree(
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

  private async checkRooms(ids: string[]) {
    const rooms = await Room.query({ client: this.trx }).whereIn('id', ids).where('isActive', true)
    if (rooms.length < ids.length) throw new ReferenceNotFound()
  }

  /**
   * The substitute sees the pupils on that day: it is a teacher, and nobody opens
   * them to oneself with a lent right only, nor to one's own family.
   */
  private async checkSubstitute(teacherId: string, day: string, grants: Grant[]) {
    const roles = await rolesOfAll([teacherId], day, this.trx)
    if (!roles.get(teacherId)?.includes('teacher')) throw new TeacherRefused()
    if (teacherId !== this.rights.personId) {
      await new PersonScope(this.rights, this.trx).refuseFamily(teacherId)
    } else if (grants.every(isLent)) throw new LastingGain()
  }

  private shownAt({ isUrgent }: Choice) {
    return isUrgent ? null : this.morning
  }

  private hold(choice: Choice) {
    return holdBack([choice.id], this.shownAt(choice), this.trx)
  }

  private async save(lesson: Occurrence, choice: Choice) {
    await lesson
      .merge({
        changedBy: this.rights.personId,
        changedAt: DateTime.now(),
        shownAt: this.shownAt(choice),
        version: lesson.version + 1,
      })
      .save()
    if (choice.isUrgent) await showWaiting([lesson.id], this.trx)
  }

  private async note(personId: string, { subject, groups, heldOn }: Occurrence) {
    const names = groups.map(({ name }) => name).toSorted()
    const detail = [subject.name, names.join(', '), heldOn].join(' | ')
    const event = { kind: 'substitute_named', personId, detail, ...this.author } as const
    await new SecurityLog().record(event, this.trx)
  }
}
