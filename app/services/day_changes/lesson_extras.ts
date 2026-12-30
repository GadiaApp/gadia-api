import { ReferenceNotFound } from '#exceptions/structure_exceptions'
import { LessonClash, LessonNotFound } from '#exceptions/day_exceptions'
import { InvalidPlace } from '#exceptions/timetable_exceptions'
import Group from '#models/group'
import Occurrence from '#models/occurrence'
import Subject from '#models/subject'
import LessonWriter, { type Choice, idsOf, overlaps } from '#services/day_changes/lesson_writer'
import { grantsOver, usedGrants } from '#services/day_changes/reach'
import DaySnapshot from '#services/day_changes/snapshot'
import { lockOpenYear } from '#services/school_calendar'

export interface ExtraLesson {
  day: string
  startMinute: number
  endMinute: number
  subjectId: string
  groupIds: string[]
  teacherIds: string[]
  roomIds: string[]
  isRoomPending: boolean
}

/**
 * Lessons that no timetable has, and lessons that take the pupils of another one. The lessons that
 * they replace are cancelled, and come back with their end.
 */
export default class LessonExtras extends LessonWriter {
  /**
   * Adds a lesson. "replaced" are those of its pupils at the same time, that somebody has seen and
   * accepted to cancel.
   */
  async add(
    id: string,
    { day, isRoomPending, ...lesson }: ExtraLesson,
    isUrgent: boolean,
    replaced: Omit<Choice, 'isUrgent'>[]
  ) {
    const { startMinute, endMinute, subjectId, groupIds, teacherIds, roomIds } = lesson
    if (endMinute <= startMinute) throw new InvalidPlace()
    const { schoolYearId, grants } = await this.reach(groupIds)
    this.refuseBegun({ heldOn: day, startMinute }, grants)
    await this.checkRooms(roomIds)
    const subject = await Subject.find(subjectId, { client: this.trx })
    if (!subject) throw new ReferenceNotFound()
    for (const teacherId of teacherIds) await this.checkSubstitute(teacherId, day, grants, subject)
    const opened = []
    for (const one of replaced) {
      const choice = { ...one, isUrgent }
      const { lesson: other } = await this.open(choice)
      await this.refuseReplacing(other)
      opened.push({ other, choice })
    }
    const days = { from: day, to: day }
    const snapshot = await DaySnapshot.load(schoolYearId, days, this.trx, groupIds)
    if (!snapshot.isOpen(day)) throw new InvalidPlace()
    const moment = { heldOn: day, startMinute, endMinute }
    const people = { teacherIds, groupIds, roomIds }
    const clashes = snapshot.check(
      { ...moment, ...people },
      opened.map(({ other }) => other.id)
    )
    if (clashes.length > 0) throw new LessonClash(clashes)

    const created = await Occurrence.create(
      {
        id,
        originId: id,
        schoolYearId,
        subjectId,
        isExtra: true,
        isRoomPending,
        countedMinutes: endMinute - startMinute,
        ...moment,
        plannedOn: day,
        plannedStartMinute: startMinute,
        plannedEndMinute: endMinute,
        version: 0,
      },
      { client: this.trx }
    )
    await this.writeGroups(created, groupIds)
    await created.related('teachers').attach(teacherIds, this.trx)
    await created.related('rooms').attach(roomIds, this.trx)
    for (const { other, choice } of opened) {
      const isMet = overlaps(created, other)
      if (!isMet || !snapshot.sharesPupils(groupIds, idsOf(other.groups), day))
        throw new InvalidPlace()
      await this.replace(other, created, choice)
    }
    await created.load((loader) => loader.load('groups').load('subject'))
    await this.save(created, { id, version: 0, isUrgent })
    for (const teacherId of teacherIds) await this.note(teacherId, created)
    return { id }
  }

  /**
   * Erases an extra lesson that has not begun. The families see it until the next morning, as any
   * change of the evening.
   */
  async remove(choice: Choice) {
    const { lesson } = await this.open(choice)
    if (!lesson.isExtra) throw new LessonNotFound()
    await this.refuseCalled(lesson)
    await this.hold(choice)
    lesson.isCancelled = true
    await this.save(lesson, choice)
    const keptCancelled = await this.giveBack(lesson, choice)
    await lesson.delete()
    return { keptCancelled }
  }

  /**
   * Brings the pupils of another lesson to this one. The teachers of this lesson see them on that
   * day, as a substitute does.
   */
  async join(first: Choice, second: Choice) {
    if (first.id === second.id) throw new InvalidPlace()
    const { lesson, grants } = await this.open(first)
    const { lesson: other, grants: otherGrants } = await this.open(second)
    await this.refuseCalled(lesson)
    this.refuseCancelled(lesson)
    await this.refuseReplacing(other)
    if (lesson.isExtra || other.isExtra || !overlaps(lesson, other)) throw new InvalidPlace()
    const { heldOn, startMinute, endMinute, schoolYearId } = lesson
    const known = idsOf(lesson.groups)
    const added = idsOf(other.groups).filter((id) => !known.includes(id))
    if (added.length === 0) throw new InvalidPlace()
    const days = { from: heldOn, to: heldOn }
    const snapshot = await DaySnapshot.load(schoolYearId, days, this.trx, added)
    const pupils = { groupIds: added, teacherIds: [], roomIds: [] }
    const moment = { heldOn, startMinute, endMinute }
    const clashes = snapshot.check({ ...moment, ...pupils }, [lesson.id, other.id])
    if (clashes.length > 0) throw new LessonClash(clashes)
    const teacherIds = idsOf(lesson.teachers)
    for (const id of teacherIds) {
      await this.checkSubstitute(id, heldOn, grants, lesson.subject)
      await this.checkSubstitute(id, heldOn, otherGrants, lesson.subject)
    }

    await this.hold(first)
    lesson.hasOwnGroups = true
    await this.writeGroups(lesson, [...known, ...added])
    await this.replace(other, lesson, { ...second, isUrgent: first.isUrgent })
    await this.save(lesson, first)
    await lesson.load('groups')
    for (const id of teacherIds) await this.note(id, lesson)
  }

  /**
   * A lesson that already replaces others keeps them: nobody would give them back.
   */
  private async refuseReplacing(lesson: Occurrence) {
    await this.refuseCalled(lesson)
    this.refuseCancelled(lesson)
    const held = await Occurrence.query({ client: this.trx })
      .where({ replacedById: lesson.id })
      .first()
    if (held) throw new InvalidPlace()
  }

  private async replace(lesson: Occurrence, by: Occurrence, choice: Choice) {
    await this.hold(choice)
    lesson.merge({ isCancelled: true, replacedById: by.id })
    await this.save(lesson, choice)
  }

  /**
   * Locks the year of these classes and groups, when this person can change all their lessons.
   */
  private async reach(groupIds: string[]) {
    const groups = await Group.query({ client: this.trx }).whereIn('id', groupIds)
    const years = new Set(groups.map(({ schoolYearId }) => schoolYearId))
    const grants = grantsOver(this.rights, groups)
    if (groups.length < groupIds.length || years.size !== 1) throw new ReferenceNotFound()
    if (grants.length === 0) throw new LessonNotFound()
    for (const grant of usedGrants(grants)) this.grants.add(grant)
    const [schoolYearId] = years
    await lockOpenYear(schoolYearId, this.trx)
    return { schoolYearId, grants }
  }
}
