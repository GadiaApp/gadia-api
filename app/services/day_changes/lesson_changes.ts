import { DateTime } from 'luxon'
import type { Grant } from '#contracts/rights'
import { LessonClash, NothingToRestore } from '#exceptions/day_exceptions'
import { LastingGain, ReferenceNotFound, TeacherRefused } from '#exceptions/structure_exceptions'
import { InvalidPlace } from '#exceptions/timetable_exceptions'
import Lesson from '#models/lesson'
import Occurrence from '#models/occurrence'
import { schoolTime } from '#services/calendar'
import LessonWriter, {
  type Choice,
  findTypical,
  idsOf,
  ROOMS,
  TEACHERS,
} from '#services/day_changes/lesson_writer'
import { grantsOver, usedGrants } from '#services/day_changes/reach'
import DaySnapshot from '#services/day_changes/snapshot'
import { findEnd } from '#services/day_changes/usual_length'
import { findClashes } from '#services/occurrences/clashes'
import { holdBack } from '#services/occurrences/hold_back'
import { loadCalendar } from '#services/occurrences/load'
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
    for (const id of added) await this.checkSubstitute(id, lesson.heldOn, grants)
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
        for (const id of arriving) await this.checkSubstitute(id, one.heldOn, own)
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
      await this.hold(own)
      one.merge({ hasOwnRooms: true, isRoomPending: isPending })
      await one.related('rooms').sync(roomIds, true, this.trx)
      await this.save(one, own)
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
   * Goes back to the published timetable. The lesson of an absent teacher then
   * waits for a decision again.
   */
  async restore(choice: Choice) {
    const { lesson, grants } = await this.open(choice)
    await this.refuseCalled(lesson)
    if (lesson.isExtra) return this.restoreExtra(lesson, choice, grants)
    const days = { from: lesson.plannedOn, to: lesson.plannedOn }
    const snapshot = await DaySnapshot.load(lesson.schoolYearId, days, this.trx)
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
      isRoomPending: typical.isRoomPending,
      groupAbsenceId: null,
      replacedById: null,
    })
    const year = { school_year_id: lesson.schoolYearId }
    await lesson.related('teachers').sync(teacherIds, true, this.trx)
    await lesson.related('replacedTeachers').sync([], true, this.trx)
    await lesson.related('rooms').sync(roomIds, true, this.trx)
    const groups = Object.fromEntries(groupIds.map((id) => [id, year]))
    await lesson.related('groups').sync(groups, true, this.trx)
    await this.save(lesson, choice)
    return { keptCancelled: await this.giveBack(lesson, choice) }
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
    const clashes = there.checkReturn({ ...next, ...people }, lesson.id, false)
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
    for (const id of substitutes) await this.checkSubstitute(id, day, grants)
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
