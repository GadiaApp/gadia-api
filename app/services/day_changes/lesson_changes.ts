import { DateTime } from 'luxon'
import type { Grant } from '#contracts/rights'
import { LessonCalled } from '#exceptions/attendance_exceptions'
import {
  LessonBegun,
  LessonClash,
  LessonNotFound,
  NothingToRestore,
} from '#exceptions/day_exceptions'
import { LastingGain, ReferenceNotFound, TeacherRefused } from '#exceptions/structure_exceptions'
import { InvalidPlace } from '#exceptions/timetable_exceptions'
import Lesson from '#models/lesson'
import Occurrence from '#models/occurrence'
import { schoolTime } from '#services/calendar'
import LessonWriter, {
  type Choice,
  findTypical,
  idsOf,
  overlaps,
  ROOMS,
  TEACHERS,
} from '#services/day_changes/lesson_writer'
import { grantsOver, usedGrants } from '#services/day_changes/reach'
import { isRoomOpen, roomTypeOf, withRoomChoice } from '#services/day_changes/room_types'
import DaySnapshot, { type Candidate } from '#services/day_changes/snapshot'
import { findEnd } from '#services/day_changes/usual_length'
import { findClashes } from '#services/occurrences/clashes'
import { holdBack } from '#services/occurrences/hold_back'
import { hasBegun, type TypicalLesson } from '#services/occurrences/plan'

export interface NewPlace {
  day: string
  startMinute: number

  /**
   * Missing to keep the same ones
   */
  roomIds?: string[]
}

export interface RoomChoice {
  roomIds: string[]

  /**
   * The rooms are kept, or still to be found: nobody is told yet
   */
  isPending: boolean
}

export type SkippedReason = 'changed' | 'taken' | 'refused'

/**
 * What became of the same lesson in the next weeks
 */
export interface Repeated {
  changed: number
  skipped: { day: string; reason: SkippedReason }[]
}

/** A lesson that goes back to its own time with another one */
interface Partner {
  lesson: Occurrence
  candidate: Candidate
}

/** Why a lesson cannot go back with another one */
const STUCK = [LessonBegun, LessonCalled, LessonNotFound, NothingToRestore]

const momentOf = ({ heldOn, startMinute, endMinute }: Occurrence) => ({
  heldOn,
  startMinute,
  endMinute,
})

const isAtPlannedTime = (one: Occurrence) =>
  one.heldOn === one.plannedOn &&
  one.startMinute === one.plannedStartMinute &&
  one.endMinute === one.plannedEndMinute

/**
 * Changes the real lessons one by one. It checks what somebody has decided: it
 * never looks for a solution.
 */
export default class LessonChanges extends LessonWriter {
  /**
   * Gives the lesson to another teacher. "absentId" is the one who leaves it,
   * and is missing when the lesson has nobody.
   */
  async substitute(
    choice: Choice,
    teacherId: string,
    absentId: string | null,
    until?: string
  ): Promise<Repeated> {
    const { lesson, grants } = await this.open(choice)
    const current = idsOf(lesson.teachers)
    const isKnown = absentId === null ? current.length === 0 : current.includes(absentId)
    if (!isKnown || current.includes(teacherId)) throw new ReferenceNotFound()
    const next = [...current.filter((id) => id !== absentId), teacherId]
    return this.setTeachers(lesson, next, { choice, grants, until })
  }

  /**
   * Chooses everybody who gives the lesson: somebody can join the usual teacher.
   */
  async changeTeachers(choice: Choice, teacherIds: string[], until?: string): Promise<Repeated> {
    const { lesson, grants } = await this.open(choice)
    return this.setTeachers(lesson, teacherIds, { choice, grants, until })
  }

  private async setTeachers(
    lesson: Occurrence,
    teacherIds: string[],
    { choice, grants, until }: { choice: Choice; grants: Grant[]; until?: string }
  ) {
    this.refuseCancelled(lesson)
    const former = idsOf(lesson.teachers)
    const added = teacherIds.filter((id) => !former.includes(id))
    const left = former.filter((id) => !teacherIds.includes(id))
    for (const id of added) await this.checkSubstitute(id, lesson.heldOn, grants, lesson.subject)
    await this.checkFree(lesson, { teacherIds }, TEACHERS)
    const typical = await findTypical(lesson, this.trx)
    await this.writeTeachers(lesson, teacherIds, typical, choice)
    return this.repeat(lesson, until, async (one, snapshot, own) => {
      const present = idsOf(one.teachers)
      if (one.hasOwnTeachers || left.some((id) => !present.includes(id))) return 'changed'
      const arriving = added.filter((id) => !present.includes(id))
      const next = [...present.filter((id) => !left.includes(id)), ...arriving]
      const moment = { ...momentOf(one), teacherIds: arriving, groupIds: [], roomIds: [] }
      if (snapshot.check(moment, [one.id]).length > 0) return 'taken'
      try {
        for (const id of arriving) await this.checkSubstitute(id, one.heldOn, own, one.subject)
      } catch (error) {
        if (error instanceof TeacherRefused || error instanceof LastingGain) return 'refused'
        throw error
      }
      const expected = await findTypical(one, this.trx)
      await this.writeTeachers(one, next, expected, { ...choice, id: one.id })
      return null
    })
  }

  /**
   * Keeps the names of the usual teachers who do not come: the families read them.
   */
  private async writeTeachers(
    lesson: Occurrence,
    teacherIds: string[],
    typical: TypicalLesson | undefined,
    choice: Choice
  ) {
    const usual = typical?.teachersOn(lesson.heldOn) ?? []
    const former = idsOf(lesson.teachers)
    const expected = [...idsOf(lesson.replacedTeachers), ...usual]
    const gone = new Set(expected.filter((id) => !teacherIds.includes(id)))
    await this.hold(choice)
    lesson.hasOwnTeachers =
      !lesson.isExtra && (gone.size > 0 || teacherIds.some((id) => !usual.includes(id)))
    await lesson.related('teachers').sync(teacherIds, true, this.trx)
    await lesson.related('replacedTeachers').sync([...gone], true, this.trx)
    await this.save(lesson, choice)
    for (const id of teacherIds) if (!former.includes(id)) await this.note(id, lesson)
  }

  async cancel(choice: Choice, isAlone = true) {
    const { lesson } = await this.open(choice)
    await this.refuseCalled(lesson)
    this.refuseCancelled(lesson)
    await this.hold(choice)
    lesson.isCancelled = true
    if (lesson.hasOwnGroups && isAlone) await this.leaveOthers(lesson)
    await this.save(lesson, choice)
    return { keptCancelled: isAlone ? await this.giveBack(lesson, choice) : [] }
  }

  /**
   * Cancels many lessons at once, or none of them. The lessons that these ones replaced stay
   * cancelled: nobody wants them back on a day that is cancelled as a whole.
   */
  async cancelAll(choices: Choice[]) {
    for (const choice of choices) await this.cancel(choice, false)
    return { keptCancelled: [] as string[] }
  }

  /**
   * Goes back to the published timetable for each of these lessons. Those that cannot come back
   * are told, and stay as they are.
   */
  async restoreAll(choices: Choice[]) {
    const kept = new Set<string>()
    for (const choice of choices) {
      if (this.changed.has(choice.id)) continue
      try {
        const { keptCancelled } = await this.restore(choice)
        for (const id of keptCancelled) kept.add(id)
      } catch (error) {
        if (!(error instanceof LessonClash || error instanceof NothingToRestore)) throw error
        kept.add(choice.id)
      }
    }
    return { keptCancelled: await this.withoutGivenBack([...kept]) }
  }

  /**
   * A lesson that could not come back by itself may have come back with the one that replaced it.
   */
  private async withoutGivenBack(ids: string[]) {
    const seen = ids.filter((id) => this.changed.has(id))
    const back = await Occurrence.query({ client: this.trx })
      .whereIn('id', seen)
      .where('isCancelled', false)
    const given = new Set(idsOf(back))
    return ids.filter((id) => !given.has(id))
  }

  async changeRooms(
    choice: Choice,
    { roomIds, isPending }: RoomChoice,
    until?: string
  ): Promise<Repeated> {
    const { lesson } = await this.open(choice)
    this.refuseCancelled(lesson)
    await this.checkRooms(roomIds)
    await this.checkFree(lesson, { roomIds }, ROOMS)
    const write = async (one: Occurrence) => {
      const own = { ...choice, id: one.id }
      await one.load('lesson', withRoomChoice)
      const isChange = !isRoomOpen(one)
      if (isChange) await this.hold(own)
      one.merge({ hasOwnRooms: true, isRoomPending: isPending })
      await one.related('rooms').sync(roomIds, true, this.trx)
      if (isChange) await this.save(one, own)
      else await this.saveQuietly(one)
    }
    await write(lesson)
    return this.repeat(lesson, until, async (one, snapshot) => {
      if (one.hasOwnRooms && !one.isRoomPending) return 'changed'
      const moment = { ...momentOf(one), teacherIds: [], groupIds: [], roomIds }
      if (snapshot.check(moment, [one.id]).length > 0) return 'taken'
      await write(one)
      return null
    })
  }

  /**
   * Does the same to the lesson of the next weeks, until a day. A week where it is not possible
   * stays as it was, and is told: the others do not wait for it.
   */
  private async repeat(
    { id, originId, isExtra, plannedOn, schoolYearId }: Occurrence,
    until: string | undefined,
    change: (
      one: Occurrence,
      snapshot: DaySnapshot,
      grants: Grant[]
    ) => Promise<SkippedReason | null>
  ): Promise<Repeated> {
    const result: Repeated = { changed: 1, skipped: [] }
    if (!until || isExtra) return result
    const next = await Occurrence.query({ client: this.trx })
      .where({ originId, schoolYearId, isCancelled: false })
      .where('plannedOn', '>', plannedOn)
      .where('plannedOn', '<=', until)
      .whereNot({ id })
      .orderBy('plannedOn')
      .forUpdate()
      .preload('teachers')
      .preload('replacedTeachers')
      .preload('groups')
      .preload('rooms')
      .preload('subject')
    const now = schoolTime()
    const coming = next.filter((one) => !hasBegun(one, now))
    if (coming.length === 0) return result
    const days = coming.map(({ heldOn }) => heldOn).toSorted()
    const period = { from: days[0], to: days.at(-1)! }
    const snapshot = await DaySnapshot.load(schoolYearId, period, this.trx)
    for (const one of coming) {
      const grants = grantsOver(this.rights, one.groups)
      const reason = grants.length > 0 ? await change(one, snapshot, grants) : 'refused'
      if (!reason) for (const grant of usedGrants(grants)) this.grants.add(grant)
      if (reason) result.skipped.push({ day: one.heldOn, reason })
      else result.changed += 1
    }
    return result
  }

  /**
   * Changes when a lesson starts or ends, on the same day, whatever the slots. Only the time that
   * it did not have yet has to be free.
   */
  async changeHours(
    choice: Choice,
    { startMinute, endMinute }: { startMinute: number; endMinute: number }
  ) {
    const { lesson, grants } = await this.open(choice)
    await this.refuseCalled(lesson)
    this.refuseCancelled(lesson)
    if (endMinute <= startMinute) throw new InvalidPlace()
    const { heldOn } = lesson
    this.refuseBegun({ heldOn, startMinute }, grants)
    const groupIds = idsOf(lesson.groups)
    const days = { from: heldOn, to: heldOn }
    const snapshot = await DaySnapshot.load(lesson.schoolYearId, days, this.trx, groupIds)
    const people = { groupIds, teacherIds: idsOf(lesson.teachers), roomIds: idsOf(lesson.rooms) }
    const added = [
      { startMinute, endMinute: Math.min(endMinute, lesson.startMinute) },
      { startMinute: Math.max(startMinute, lesson.endMinute), endMinute },
    ].filter((part) => part.startMinute < part.endMinute)
    const clashes = added.flatMap((part) =>
      snapshot.check({ heldOn, ...part, ...people }, [lesson.id])
    )
    if (clashes.length > 0) throw new LessonClash([...new Set(clashes)])
    await this.hold(choice)
    lesson.merge({ startMinute, endMinute })
    lesson.isMoved = !isAtPlannedTime(lesson)
    await this.save(lesson, choice)
    return { keptCancelled: await this.leavePlace(lesson, choice) }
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
    return { keptCancelled: await this.leavePlace(lesson, choice) }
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
    for (const { lesson, choice } of opened) await this.leavePlace(lesson, choice)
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
    await this.leavePlace(one, first)
    await this.leavePlace(other, { ...second, isUrgent: first.isUrgent })
    for (const teacherId of forOne) await this.note(teacherId, one)
    for (const teacherId of forOther) await this.note(teacherId, other)
  }

  /**
   * Goes back to the published timetable. The lesson of an absent teacher then waits for a decision
   * again. The lessons that were exchanged with this one take back their own time with it: none of
   * them could do it alone.
   */
  async restore(choice: Choice) {
    const { lesson, grants } = await this.open(choice)
    await this.refuseCalled(lesson)
    if (lesson.isExtra) return this.restoreExtra(lesson, choice, grants)
    const { next, typical } = await this.planReturn(lesson, grants)
    const { groupIds } = typical
    const isChosen = await this.keepsChosenRoom(lesson)
    const roomIds = isChosen ? idsOf(lesson.rooms) : typical.roomIds
    const teacherIds = typical.teachersOn(next.heldOn)
    const partners = await this.findPartners(lesson, { ...next, groupIds, roomIds, teacherIds })

    await this.hold(choice)
    lesson.merge({
      ...next,
      isMoved: false,
      isCancelled: false,
      hasOwnTeachers: false,
      hasOwnGroups: false,
      hasOwnRooms: isChosen,
      isRoomPending: !isChosen && typical.isRoomPending,
      groupAbsenceId: null,
      replacedById: null,
    })
    await lesson.related('teachers').sync(teacherIds, true, this.trx)
    await lesson.related('replacedTeachers').sync([], true, this.trx)
    await lesson.related('rooms').sync(roomIds, true, this.trx)
    await this.writeGroups(lesson, groupIds)
    await this.save(lesson, choice)
    for (const partner of partners) await this.takeBackTime(partner, choice)
    return { keptCancelled: await this.giveBack(lesson, choice) }
  }

  /**
   * The timetable has no room to go back to when it only gives a type: the one that was chosen
   * stays, unless the lesson was at another time or cancelled, where it may be taken since.
   */
  private async keepsChosenRoom(lesson: Occurrence) {
    if (!lesson.hasOwnRooms || lesson.isRoomPending || lesson.isMoved || lesson.isCancelled)
      return false
    await lesson.load('lesson', withRoomChoice)
    const type = roomTypeOf(lesson)
    if (!type || lesson.rooms.length === 0) return false
    for (const room of lesson.rooms) await room.load('types')
    return lesson.rooms.every(({ types }) => types.some(({ id }) => id === type.id))
  }

  /**
   * When a lesson takes place in the published timetable, if it still has it then.
   */
  private async planReturn(lesson: Occurrence, grants: Grant[]) {
    const { schoolYearId, plannedOn, plannedStartMinute, plannedEndMinute } = lesson
    const days = { from: plannedOn, to: plannedOn }
    const snapshot = await DaySnapshot.load(schoolYearId, days, this.trx)
    const typical = await findTypical(lesson, this.trx)
    const isThere =
      typical?.startMinute === plannedStartMinute &&
      typical.endMinute === plannedEndMinute &&
      typical.weekday === DateTime.fromISO(plannedOn).weekday &&
      snapshot.isOpen(plannedOn)
    if (!typical || !isThere) throw new NothingToRestore()
    if (typical.week !== null && typical.week !== snapshot.letterOf(plannedOn))
      throw new NothingToRestore()
    const next = { heldOn: plannedOn, startMinute: plannedStartMinute, endMinute: plannedEndMinute }
    this.refuseBegun(next, grants)
    return { next, typical }
  }

  /**
   * Finds the lessons to send back with this one, from the one that has its place to the one whose
   * place it has. A lesson that came there for another reason is not undone: this is then refused.
   */
  private async findPartners(lesson: Occurrence, candidate: Candidate): Promise<Partner[]> {
    const partners: Partner[] = []
    const returning = [candidate]
    const ids = [lesson.id]
    const snapshots: DaySnapshot[] = []
    for (const one of returning) {
      const days = { from: one.heldOn, to: one.heldOn }
      const there = await DaySnapshot.load(lesson.schoolYearId, days, this.trx, one.groupIds)
      snapshots.push(there)
      for (const { id, version } of there.inTheWay(one, ids)) {
        const partner = await this.openPartner(id, version)
        if (!partner) throw new LessonClash(there.checkReturn(one, ids))
        ids.push(id)
        partners.push(partner)
        returning.push(partner.candidate)
      }
    }
    const clashes = returning.flatMap((one, index) => snapshots[index].checkReturn(one, ids))
    if (clashes.length > 0) throw new LessonClash([...new Set(clashes)])
    const isExchanged = partners.some((one) => overlaps(one.candidate, lesson))
    if (partners.length > 0 && !isExchanged)
      throw new LessonClash(snapshots[0].checkReturn(candidate, [lesson.id]))
    return partners
  }

  /**
   * Reads a lesson that left its own time, with what it takes back. Null when it cannot go back.
   */
  private async openPartner(id: string, version: number): Promise<Partner | null> {
    try {
      const { lesson, grants } = await this.open({ id, version, isUrgent: false })
      if (!lesson.isMoved || lesson.isExtra) return null
      await this.refuseCalled(lesson)
      const { next, typical } = await this.planReturn(lesson, grants)
      const teacherIds = lesson.hasOwnTeachers
        ? idsOf(lesson.teachers)
        : typical.teachersOn(next.heldOn)
      const people = { teacherIds, groupIds: idsOf(lesson.groups), roomIds: idsOf(lesson.rooms) }
      return { lesson, candidate: { ...next, ...people } }
    } catch (error) {
      if (STUCK.some((Refusal) => error instanceof Refusal)) return null
      throw error
    }
  }

  /**
   * Only the time is undone: a substitute or another room was a decision of its own.
   */
  private async takeBackTime({ lesson, candidate }: Partner, choice: Choice) {
    const own = { ...choice, id: lesson.id }
    const { heldOn, startMinute, endMinute, teacherIds } = candidate
    await this.hold(own)
    lesson.merge({ heldOn, startMinute, endMinute, isMoved: false })
    await lesson.related('teachers').sync(teacherIds, true, this.trx)
    await this.save(lesson, own)
  }

  /**
   * An extra lesson takes place again, at its first time: no timetable tells who gives it.
   */
  private async restoreExtra(lesson: Occurrence, choice: Choice, grants: Grant[]) {
    if (!lesson.isCancelled && !lesson.isMoved) throw new NothingToRestore()
    const heldOn = lesson.plannedOn
    const next = {
      heldOn,
      startMinute: lesson.plannedStartMinute,
      endMinute: lesson.plannedEndMinute,
    }
    this.refuseBegun(next, grants)
    const groupIds = idsOf(lesson.groups)
    const days = { from: heldOn, to: heldOn }
    const there = await DaySnapshot.load(lesson.schoolYearId, days, this.trx, groupIds)
    if (!there.isOpen(heldOn)) throw new NothingToRestore()
    const people = { groupIds, teacherIds: idsOf(lesson.teachers), roomIds: idsOf(lesson.rooms) }
    const clashes = there.checkReturn({ ...next, ...people }, [lesson.id], false)
    if (clashes.length > 0) throw new LessonClash(clashes)
    await this.hold(choice)
    lesson.merge({ ...next, isMoved: false, isCancelled: false, groupAbsenceId: null })
    await this.save(lesson, choice)
    return { keptCancelled: [] as string[] }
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
    const groupIds = idsOf(lesson.groups)
    const days = { from: day, to: day }
    const snapshot = await DaySnapshot.load(lesson.schoolYearId, days, this.trx, groupIds)
    const { weekday } = DateTime.fromISO(day)
    const typicalLesson = lesson.lessonId
      ? await Lesson.findOrFail(lesson.lessonId, { client: this.trx })
      : null
    const endMinute = findEnd(snapshot.grid, { weekday, startMinute }, lesson, typicalLesson)
    if (endMinute === null || !snapshot.isOpen(day)) throw new InvalidPlace()
    this.refuseBegun({ heldOn: day, startMinute }, grants)

    const typical = await findTypical(lesson, this.trx)
    const usual = typical?.teachersOn(day)
    const present = idsOf(lesson.teachers)
    const teacherIds = lesson.hasOwnTeachers ? present : (usual ?? present)
    const isCarried = (lesson.hasOwnTeachers || lesson.isExtra) && day !== lesson.heldOn
    const substitutes = isCarried ? present.filter((id) => !usual?.includes(id)) : []
    for (const id of substitutes) await this.checkSubstitute(id, day, grants, lesson.subject)
    const next = { heldOn: day, startMinute, endMinute }
    const clashes = snapshot.check(
      { ...next, teacherIds, groupIds, roomIds: roomIds ?? idsOf(lesson.rooms) },
      ignored
    )
    if (clashes.length > 0) throw new LessonClash(clashes)
    lesson.merge(next)
    lesson.isMoved = !isAtPlannedTime(lesson)
    await lesson.related('teachers').sync(teacherIds, true, this.trx)
    if (roomIds) {
      lesson.merge({ hasOwnRooms: true, isRoomPending: false })
      await lesson.related('rooms').sync(roomIds, true, this.trx)
    }
    return substitutes
  }
}
