import { DateTime } from 'luxon'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import Booking from '#models/booking'
import DaySlot from '#models/day_slot'
import GroupAbsence from '#models/group_absence'
import SchoolYear from '#models/school_year'
import TeacherAbsence from '#models/teacher_absence'
import Unavailability from '#models/unavailability'
import DayGrid from '#services/day_grid'
import { covers, type Moment } from '#services/day_changes/period'
import { groupBy } from '#services/group_by'
import { findClashes, type SharesPupils } from '#services/occurrences/clashes'
import { loadCalendar, loadHeld } from '#services/occurrences/load'
import type { Calendar, HeldOccurrence } from '#services/occurrences/plan'
import { loadSharing } from '#services/occurrences/sharing'

export const DAY_CLASHES = [
  'teacher_busy',
  'teacher_away',
  'pupils_busy',
  'pupils_away',
  'room_busy',
] as const

export type DayClash = (typeof DAY_CLASHES)[number]

/**
 * A lesson that could take place, with the people and the rooms to check
 */
export interface Candidate extends Moment {
  teacherIds: string[]
  groupIds: string[]
  roomIds: string[]
}

export interface Days {
  from: string
  to: string
}

interface Source {
  lessons: HeldOccurrence[]
  teacherAbsences: TeacherAbsence[]
  groupAbsences: GroupAbsence[]
  bookings: Booking[]
  unavailabilities: Unavailability[]
  calendar: Calendar
  year: SchoolYear
  grid: DayGrid
  sharesPupils: SharesPupils
}

const readDay = (day: string) => DateTime.fromISO(day, { zone: 'utc' })

/**
 * The real lessons of a few days, with everything that can stop another one. The
 * same check fills the lists of a screen and accepts a change, so that a screen
 * never offers what is then refused. It says what is free, and chooses nothing.
 */
export default class DaySnapshot {
  private byDay: (day: string) => HeldOccurrence[]

  constructor(private source: Source) {
    this.byDay = groupBy(source.lessons, ({ heldOn }) => heldOn)
  }

  static async load(
    schoolYearId: string,
    days: Days,
    client: QueryClientContract,
    groupIds: string[] = []
  ) {
    const { from, to } = days
    const lessons = await loadHeld(schoolYearId, days, client)
    const groupAbsences = await GroupAbsence.query({ client })
      .where({ schoolYearId })
      .whereNull('seenUntil')
      .where('startsOn', '<=', to)
      .where('endsOn', '>=', from)
    const known = [...lessons.flatMap((one) => one.groupIds), ...groupIds]
    return new DaySnapshot({
      lessons,
      bookings: await Booking.query({ client })
        .whereNotNull('roomId')
        .where('state', 'accepted')
        .where('startsOn', '<=', to)
        .where('endsOn', '>=', from),
      groupAbsences,
      teacherAbsences: await TeacherAbsence.query({ client })
        .where('startsOn', '<=', to)
        .where('endsOn', '>=', from),
      unavailabilities: await Unavailability.query({ client }).where({
        schoolYearId,
        isRequired: true,
      }),
      calendar: await loadCalendar(schoolYearId, client),
      year: await SchoolYear.query({ client }).where('id', schoolYearId).firstOrFail(),
      grid: new DayGrid(await DaySlot.query({ client }).where({ schoolYearId })),
      sharesPupils: await loadSharing(
        [...known, ...groupAbsences.map(({ groupId }) => groupId)],
        client
      ),
    })
  }

  get grid() {
    return this.source.grid
  }

  get sharesPupils() {
    return this.source.sharesPupils
  }

  /**
   * Tells whether somebody or a room is never there at this time, or whether the
   * pupils of a group are out.
   */
  isClosed(targetId: string, moment: Moment) {
    const { groupAbsences, sharesPupils } = this.source
    return (
      this.isAway(targetId, moment) ||
      this.isUnavailable(targetId, moment) ||
      this.isBooked(targetId, moment) ||
      groupAbsences.some(
        (one) => covers(one, moment) && sharesPupils([one.groupId], [targetId], moment.heldOn)
      )
    )
  }

  get lessons() {
    return this.source.lessons
  }

  lessonsOn(day: string) {
    return this.byDay(day)
  }

  isOpen(day: string) {
    const { year, calendar } = this.source
    const isClosed = calendar.closures.some(
      ({ startsOn, endsOn }) => startsOn <= day && day <= endsOn
    )
    return year.startsOn <= day && day <= year.endsOn && !isClosed
  }

  /**
   * Whether the week of this day is A or B, if somebody has said it
   */
  letterOf(day: string) {
    return this.source.calendar.letters.get(readDay(day).startOf('week').toISODate()!) ?? null
  }

  isAway(teacherId: string, moment: Moment) {
    const { teacherAbsences } = this.source
    return teacherAbsences.some((one) => one.teacherId === teacherId && covers(one, moment))
  }

  /**
   * Tells whether a room is closed, or kept for something else than a lesson
   */
  isBooked(roomId: string, moment: Moment) {
    return this.source.bookings.some((one) => one.roomId === roomId && covers(one, moment))
  }

  /**
   * Tells who or what is taken when a lesson comes back. "ids" are the lessons that come back
   * together.
   */
  checkReturn(candidate: Candidate, ids: string[], isUsual = true): DayClash[] {
    const ignored = isUsual ? this.untouchedOn(candidate.heldOn) : []
    return this.check(candidate, [...ids, ...ignored]).filter((code) => code.endsWith('_busy'))
  }

  /**
   * The other lessons that a lesson finds in its place when it comes back
   */
  inTheWay(candidate: Candidate, ids: string[]) {
    const ignored = [...ids, ...this.untouchedOn(candidate.heldOn)]
    const held = { ...candidate, isCancelled: false }
    return this.lessonsOn(candidate.heldOn).filter(
      (one) =>
        !ignored.includes(one.id) && findClashes(held, one, this.source.sharesPupils).length > 0
    )
  }

  /**
   * Two lessons that nobody has touched were published together: their conflict, if any, was
   * accepted then.
   */
  private untouchedOn(day: string) {
    return this.lessonsOn(day)
      .filter(
        (one) =>
          !one.isExtra &&
          !one.isMoved &&
          !one.hasOwnTeachers &&
          !one.hasOwnGroups &&
          !one.hasOwnRooms
      )
      .map(({ id }) => id)
  }

  /**
   * Tells what stops a lesson. "ignored" are lessons that leave their place at
   * the same time.
   */
  check(candidate: Candidate, ignored: string[]): DayClash[] {
    const { teacherIds, groupIds, roomIds, heldOn } = candidate
    const { groupAbsences, sharesPupils } = this.source
    const held = { ...candidate, isCancelled: false }
    const found = new Set<DayClash>(
      this.lessonsOn(heldOn)
        .filter(({ id }) => !ignored.includes(id))
        .flatMap((other) => findClashes(held, other, sharesPupils))
    )
    if (teacherIds.some((id) => this.isAway(id, candidate) || this.isUnavailable(id, candidate)))
      found.add('teacher_away')
    if (roomIds.some((id) => this.isUnavailable(id, candidate) || this.isBooked(id, candidate)))
      found.add('room_busy')
    const isOut = groupAbsences.some(
      (one) => covers(one, candidate) && sharesPupils([one.groupId], groupIds, heldOn)
    )
    if (isOut || groupIds.some((id) => this.isUnavailable(id, candidate))) found.add('pupils_away')
    return DAY_CLASHES.filter((code) => found.has(code))
  }

  /**
   * Hours when somebody never works, or when a room is never free
   */
  isUnavailable(targetId: string, { heldOn, startMinute, endMinute }: Moment) {
    const { unavailabilities, calendar } = this.source
    const date = readDay(heldOn)
    const letter = calendar.letters.get(date.startOf('week').toISODate()!)
    return unavailabilities.some(
      (one) =>
        [one.teacherId, one.groupId, one.roomId].includes(targetId) &&
        one.weekday === date.weekday &&
        (one.weeks === 'all' || one.weeks === letter) &&
        one.startMinute < endMinute &&
        startMinute < one.endMinute
    )
  }
}
