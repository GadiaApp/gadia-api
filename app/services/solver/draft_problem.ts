import { createHash } from 'node:crypto'
import type {
  SolverFrequency,
  SolverLimits,
  SolverPlacement,
  SolverProblem,
  SolverSession,
  SolverSessionSet,
} from '#contracts/solver'
import DayGrid, { type Slot } from '#services/day_grid'
import HourTable from '#services/solver/hour_table'
import PersonalRules from '#services/solver/personal_rules'
import {
  loosest,
  requiredDayLessons,
  requiredLimit,
  type SoftLimit,
} from '#services/solver/soft_limits'
import DraftWishes, { type DraftWish } from '#services/solver/wishes'
import SolverNames from '#services/solver/solver_names'
import { type DatedLink, type LessonPeople, listSituations } from '#services/week_board/actors'
import WeekBoard from '#services/week_board/board'
import HalfDays from '#services/week_board/half_days'
import type {
  BoardData,
  BoardLesson,
  BoardRoom,
  Link,
  WeekBits,
  Wished,
} from '#services/week_board/types'

const lengthOf = ({ startMinute, endMinute }: Slot) => endMinute - startMinute

export interface ProblemSource {
  /**
   * The pupils and the teachers are those of this day
   */
  day: string
  data: BoardData
  people: LessonPeople[]
  enrolments: DatedLink[]
  teachings: DatedLink[]
  rooms: {
    id: string
    capacity: number | null
    isActive: boolean

    /**
     * The real capacity, when it has been set aside
     */
    seats?: number | null
  }[]
  groups: { id: string; kind?: string; levelId?: string | null; plannedSize: number | null }[]

  /**
   * Real lessons already are in their rooms: these are large enough for them, and
   * one without a known size suits everybody.
   */
  isReal?: boolean
}

/**
 * What stops a calculation, with the lines to correct:
 * - no_slots, no_lessons: nothing to calculate
 * - teacher_gone: lessons with a teacher who no longer has their course
 * - locks_clash: locked lessons that cannot take place together
 * - room_capacity: rooms whose number of seats is unknown
 * - group_size: groups without pupils, and without an expected number
 */
export type MissingCode =
  | 'no_slots'
  | 'no_lessons'
  | 'teacher_gone'
  | 'locks_clash'
  | 'room_capacity'
  | 'group_size'

export interface Missing {
  code: MissingCode
  ids: string[]
}

/**
 * What the solver does not know, or an older one only. Gadia sends something looser, or nothing, and
 * checks it in the timetable that comes back:
 * - half_days: lessons of a half-day, free or worked half-days
 * - own_limit: somebody has a stricter limit than the one that is sent, or
 *   nobody has one since somebody has none
 * - day_minutes: some lessons count for nothing in a day
 * - subject_day, subject_gap: rules of a subject
 * - link: a link that is not known, or between different weeks
 * - weekly_hours: hours of a single week
 * - wished_hours, wished_limit, wished_lunch: preferences
 * - several_rooms: only the first room is sent
 * - off_grid: locked lessons outside of the slots
 * - no_room: lessons that need a room, in a school without any that can be chosen
 * - long_travel: longer than a lesson
 * - recess: the solver is too old to know that a lesson must not cross one
 */
export type LeftOutCode =
  | 'half_days'
  | 'own_limit'
  | 'day_minutes'
  | 'subject_day'
  | 'subject_gap'
  | 'link'
  | 'weekly_hours'
  | 'wished_hours'
  | 'wished_limit'
  | 'wished_lunch'
  | 'several_rooms'
  | 'off_grid'
  | 'no_room'
  | 'long_travel'
  | 'recess'
  | 'start'

export interface LeftOut {
  code: LeftOutCode
  count: number
}

export interface Entry {
  lesson: BoardLesson
  courseId: string
  groupIds: string[]
  teacherIds: string[]
}

export interface Profile {
  groupIds: string[]
  size: number

  /**
   * Nobody: it only keeps an empty group apart from a class of its level, where its
   * pupils will come from
   */
  isAssumed?: boolean
}

/**
 * A mark of each lesson, and one for the hours, the rules, the rooms and the
 * pupils
 */
export interface Fingerprints {
  lessons: Record<string, string>
  others: string
}

/**
 * The order of the fields does not count.
 */
const digest = (value: unknown) => {
  const text = JSON.stringify(value, (_, one) =>
    one && typeof one === 'object' && !Array.isArray(one)
      ? Object.fromEntries(Object.entries(one).toSorted(([a], [b]) => (a < b ? -1 : 1)))
      : one
  )
  return createHash('sha256').update(text).digest('base64url').slice(0, 16)
}

const HALF_DAY_KINDS = new Set(['half_day_minutes', 'free_half_days', 'worked_half_days'])
const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1)
const unique = <Item>(items: Item[]) => [...new Set(items)]
const isPresent = ({ startsOn, endsOn }: DatedLink, day: string) =>
  startsOn <= day && (endsOn === null || endsOn >= day)

/**
 * Says a draft in the words of the solver. It never sends a rule that is
 * stricter than those of Gadia: "impossible" would then be a lie. Nothing that
 * names or describes somebody leaves.
 */
export default class DraftProblem {
  readonly names = new SolverNames()
  private readonly leftOutCounts = new Map<LeftOutCode, number>()
  private readonly grid: DayGrid
  private readonly weekdays: number[]

  /**
   * Weeks of the cycle: a single one when every lesson takes place every week
   */
  private readonly weeks: WeekBits[]
  readonly entries: Entry[]

  /**
   * Locked lessons that are not on the slots: they are not sent
   */
  readonly offGrid: Entry[]
  private readonly teacherIds: string[]
  private readonly groupIds: string[]
  private readonly rooms: Map<string, BoardRoom & { capacity: number | null; isActive: boolean }>
  readonly profiles: Profile[]
  private readonly closed: HourTable

  /**
   * Hours that are only closed in the week A, or B
   */
  private readonly closedIn: Map<WeekBits, HourTable>
  private readonly halfDays: HalfDays
  private readonly personal: PersonalRules
  private readonly avoided: HourTable
  private readonly missingSizes: string[] = []

  /**
   * Groups that have lessons, and no pupils yet
   */
  readonly emptyGroupIds: string[] = []

  /**
   * "isOld" is for a solver that only knows the limits of the whole school: it receives
   * the loosest ones.
   */
  constructor(
    private source: ProblemSource,
    private isOld = false
  ) {
    const { data } = source
    this.grid = new DayGrid(data.slots)
    this.weekdays = unique(this.grid.slots.map(({ weekday }) => weekday))
    this.weeks = data.lessons.some(({ weeks, canChooseWeek }) => weeks !== 3 || canChooseWeek)
      ? [1, 2]
      : [3]
    const entries = this.readEntries()
    this.offGrid = entries.filter(({ lesson }) => this.isOffGrid(lesson))
    this.entries = entries.filter(({ lesson }) => !this.isOffGrid(lesson))
    this.teacherIds = unique(this.entries.flatMap(({ teacherIds }) => teacherIds))
    this.groupIds = unique([
      ...this.entries.flatMap(({ groupIds }) => groupIds),
      ...this.findRuledGroups(),
    ])
    this.rooms = this.readRooms()
    this.profiles = this.readProfiles()
    const nameOfDay = (weekday: number) => this.names.of('day', String(weekday))
    this.closed = new HourTable(this.grid.slots, nameOfDay)
    this.avoided = new HourTable(this.grid.slots, nameOfDay)
    this.closedIn = new Map(
      this.weeks.map((week) => [
        week,
        new HourTable(this.grid.slots, nameOfDay, this.nameOfWeek(week)),
      ])
    )
    this.halfDays = new HalfDays(this.grid.slots)
    this.personal = new PersonalRules(this.entries, this.profiles, data.rules, this.halfDays)
  }

  /**
   * To be read once: the lists of what is missing and left out come with it.
   */
  build() {
    this.closeHours()
    const rooms = this.describeRooms()
    const problem: SolverProblem = {
      cycle: this.weeks.map((week) => ({ id: this.nameOfWeek(week) })),
      days: this.describeDays(),
      ...rooms.described,
      equipment: [],
      teachers: this.teacherIds
        .map((id) => ({
          id: this.names.of('teacher', id),
          unavailable: this.closedHours(id),
          avoid: this.avoided.of(id),
          ...this.describePerson('teacher', [id]),
        }))
        .toSorted(byId),
      groups: this.groupIds
        .map((id) => ({ id: this.names.of('group', id), unavailable: this.closedHours(id) }))
        .toSorted(byId),
      profiles: this.profiles
        .map(({ groupIds, size }) => ({
          id: this.names.of('profile', groupIds.join(' ')),
          size,
          groupIds: groupIds.map((id) => this.names.of('group', id)).toSorted(),
          ...this.describePerson('class', groupIds),
        }))
        .toSorted(byId),
      courses: this.describeCourses(),
      sessions: this.entries.map((entry) => this.describeSession(entry)).toSorted(byId),
      ...this.describeLinks(),
      ...this.describeDayLimits(),
      ...this.describeWishes(rooms.described.rooms),
      locks: this.describePlaces(this.entries.filter(({ lesson }) => this.isFixed(lesson))),
      limits: this.describeLimits(),
    }
    this.countRules()
    return {
      stepsPerHour: this.grid.stepsPerHour,
      problem,
      previousTimetable: this.describePlaces(this.entries),
      fingerprints: this.takeFingerprints(),
      names: this.names,
      missing: this.findMissing(rooms.withoutCapacity),
      emptyGroupIds: this.emptyGroupIds,
      leftOut: [...this.leftOutCounts].map(([code, count]): LeftOut => ({ code, count })),
    }
  }

  private closedHours(id: string) {
    return [this.closed, ...this.closedIn.values()].flatMap((table) => table.of(id))
  }

  private describePerson(audience: 'teacher' | 'class', ids: string[]) {
    const limits = this.isOld ? null : this.personal.limitsOf(audience, ids)
    return limits && { limits }
  }

  private describeDayLimits() {
    const limits = this.isOld ? [] : this.personal.listDayLimits()
    if (limits.length === 0) return {}
    const dayLimits = limits.map(({ lessonIds, sessions, minutes }, index) => ({
      id: this.names.of('dayLimit', String(index)),
      sessionIds: lessonIds.map((id) => this.names.of('lesson', id)).toSorted(),
      ...(sessions !== null && { sessions }),
      ...(minutes !== null && { minutes }),
    }))
    return { dayLimits: dayLimits.toSorted(byId) }
  }

  /**
   * "rooms" are those that leave: the others have no name in the request.
   */
  private describeWishes(rooms: { id: string }[]) {
    if (this.isOld) return {}
    const { data, rooms: known } = this.source
    const sent = new Set(rooms.map(({ id }) => id))
    const profiles = this.profiles.filter(({ isAssumed }) => !isAssumed)
    const wishes: DraftWish[] = new DraftWishes(
      {
        data,
        entries: this.entries,
        profiles,
        teacherIds: this.teacherIds,
        weeks: this.weeks,
        halfDayCount: this.halfDays.count,
        rooms: known.filter(({ id }) => sent.has(this.names.of('room', id))),
      },
      {
        lesson: (id) => this.names.of('lesson', id),
        room: (id) => this.names.of('room', id),
        person: (audience, ids) =>
          audience === 'teacher'
            ? this.names.of('teacher', ids[0])
            : this.names.of('profile', ids.join(' ')),
        day: (weekday) => this.names.of('day', String(weekday)),
        week: (week) => this.nameOfWeek(week),
      }
    ).list()
    const { gaps } = data.rules
    for (const isStrong of [true, false]) {
      const isWanted = (one: Wished) => !one.isRequired && (one.isRelaxed ?? false) === isStrong
      const pairs = [
        ...(gaps.some(isWanted) ? this.personal.listPairs(isWanted) : []),
        ...data.links.filter(isWanted).flatMap((one) => this.personal.listLinkPairs(one) ?? []),
      ]
      for (const { kind, lessonIds } of pairs) {
        const sessionIds = lessonIds.map((id) => this.names.of('lesson', id)) as [string, string]
        wishes.push({ isStrong, rule: { kind: 'relation', relation: kind, sessionIds } })
      }
    }
    if (wishes.length === 0) return {}
    const named = wishes.map((wish, index) => ({
      id: this.names.of('wish', String(index)),
      ...wish,
    }))
    return { wishes: named.toSorted(byId) }
  }

  private leaveOut(code: LeftOutCode, count = 1) {
    if (count > 0) this.leftOutCounts.set(code, (this.leftOutCounts.get(code) ?? 0) + count)
  }

  private nameOfWeek(week: WeekBits) {
    return this.names.of('week', String(week))
  }

  /**
   * True when what happens in these weeks happens in every week of the cycle.
   */
  private isEveryWeek(weeks: WeekBits) {
    return weeks === 3 || this.weeks.length === 1
  }

  private readEntries(): Entry[] {
    const { data, people, teachings, day } = this.source
    const present = teachings.filter((link) => isPresent(link, day))
    return data.lessons.map((lesson, index) => {
      const { courseId, groupIds, teacherIds } = people[index]
      const ofCourse = present
        .filter(({ linkedId }) => linkedId === courseId)
        .map(({ ownerId }) => ownerId)
      return {
        lesson,
        courseId,
        groupIds: unique(groupIds).toSorted(),
        teacherIds: unique(
          teacherIds ? ofCourse.filter((id) => teacherIds.includes(id)) : ofCourse
        ),
      }
    })
  }

  /**
   * A group can have rules and no lesson: its pupils respect them in their other groups.
   */
  private findRuledGroups() {
    const { data, enrolments, day } = this.source
    const { unavailabilities, limits, subjectLimits } = data.rules
    const targets = new Set([
      ...unavailabilities.map(({ targetId }) => targetId),
      ...limits.map(({ targetId }) => targetId),
      ...subjectLimits.map(({ groupId }) => groupId),
    ])
    return enrolments
      .filter((link) => targets.has(link.linkedId) && isPresent(link, day))
      .map(({ linkedId }) => linkedId)
  }

  private isOffGrid({ isLocked, placement, slotCount }: BoardLesson) {
    return isLocked && placement !== null && !this.grid.holds(placement, slotCount)
  }

  private readRooms() {
    const known = new Map(this.source.rooms.map((room) => [room.id, room]))
    return new Map(
      this.source.data.rooms.map((room) => {
        const { capacity = null, isActive = true } = known.get(room.id) ?? {}
        return [room.id, { ...room, capacity, isActive, typeIds: isActive ? room.typeIds : [] }]
      })
    )
  }

  /**
   * Pupils who have exactly the same groups, among those that have lessons.
   */
  private readProfiles(): Profile[] {
    const { enrolments, groups, day } = this.source
    const used = new Set(this.groupIds)
    const owned = new Map<string, DatedLink[]>()
    for (const link of enrolments.filter(({ linkedId }) => used.has(linkedId)))
      owned.set(link.ownerId, [...(owned.get(link.ownerId) ?? []), link])
    const profiles = new Map<string, Profile>()
    for (const links of owned.values()) {
      const [groupIds = []] = listSituations(links, { startsOn: day, endsOn: day })
      if (groupIds.length === 0) continue
      const key = groupIds.join(' ')
      const profile = profiles.get(key) ?? { groupIds, size: 0 }
      profile.size += 1
      profiles.set(key, profile)
    }

    const filled = new Set([...profiles.values()].flatMap(({ groupIds }) => groupIds))
    const planned = new Map(groups.map(({ id, plannedSize }) => [id, plannedSize]))
    for (const id of this.groupIds.filter((groupId) => !filled.has(groupId))) {
      const size = planned.get(id)
      if (!size) this.missingSizes.push(id)
      profiles.set(id, { groupIds: [id], size: size || 1 })
      this.emptyGroupIds.push(id)
    }
    const known = new Map(groups.map((group) => [group.id, group]))
    const classes = this.groupIds.filter((id) => known.get(id)?.kind === 'class')
    for (const id of this.emptyGroupIds) {
      const { kind, levelId } = known.get(id) ?? {}
      if (kind !== 'group' || !levelId) continue
      for (const classId of classes.filter((one) => known.get(one)!.levelId === levelId)) {
        const groupIds = [classId, id].toSorted()
        profiles.set(groupIds.join(' '), { groupIds, size: 1, isAssumed: true })
      }
    }
    return [...profiles.values()]
  }

  private describeDays() {
    return this.weekdays.map((weekday) => ({
      id: this.names.of('day', String(weekday)),
      ...(!this.isOld && { position: weekday }),
      slots: this.grid.slots
        .filter((slot) => slot.weekday === weekday)
        .map((slot, index, day) => ({
          startMinute: slot.startMinute,
          endMinute: slot.endMinute,
          breakAfter: slot.hasBreakAfter,
          ...(slot.starts && slot.starts !== 'all' && { noStart: true }),
          ...(this.source.data.rules.protectsRecess &&
            slot.hasRecessAfter && { recessAfter: true }),
          ...(!this.isOld &&
            index > 0 &&
            this.halfDays.of(weekday, slot.startMinute) !==
              this.halfDays.of(weekday, day[index - 1].startMinute) && { opensHalfDay: true }),
        })),
    }))
  }

  /**
   * Hours of the rules, earliest and latest hours, and the locked lessons that
   * are not on the slots: these really take the time of their people.
   */
  private closeHours() {
    const { unavailabilities, limits } = this.source.data.rules
    const teachers = new Set(this.teacherIds)
    const known = new Set([...this.teacherIds, ...this.groupIds, ...this.rooms.keys()])
    for (const hours of unavailabilities.filter(({ targetId }) => known.has(targetId))) {
      const { targetId, isRequired, weeks } = hours
      const isWeekly = !this.isEveryWeek(weeks)
      if (isWeekly && this.isOld) this.leaveOut('weekly_hours')
      else if (isWeekly && isRequired)
        for (const id of this.togetherWith(targetId)) this.closedIn.get(weeks)!.add(id, hours)
      else if (isWeekly) continue
      else if (isRequired) for (const id of this.togetherWith(targetId)) this.closed.add(id, hours)
      else if (teachers.has(targetId) && !hours.isRelaxed) this.avoided.add(targetId, hours)
      else if (this.isOld) this.leaveOut('wished_hours')
    }

    const people = this.profiles.filter(({ isAssumed }) => !isAssumed)
    for (const { audience, ids } of [
      ...this.teacherIds.map((id) => ({ audience: 'teacher' as const, ids: [id] })),
      ...people.map(({ groupIds }) => ({ audience: 'class' as const, ids: groupIds })),
    ]) {
      const start = requiredLimit(limits, audience, 'first_start', ids)
      const end = requiredLimit(limits, audience, 'last_end', ids)
      for (const id of ids)
        this.closed.addWhere(
          id,
          ({ startMinute, endMinute }) =>
            (start !== null && startMinute < start) || (end !== null && endMinute > end)
        )
    }

    this.leaveOut('off_grid', this.offGrid.length)
    for (const { lesson, teacherIds, groupIds } of this.offGrid)
      this.occupy(lesson, [...teacherIds, ...groupIds, ...lesson.roomIds])
    for (const { lesson } of this.entries) {
      if (lesson.roomIds.length < 2) continue
      this.leaveOut('several_rooms')
      if (this.isFixed(lesson)) this.occupy(lesson, lesson.roomIds.slice(1))
    }
  }

  /**
   * The pupils of a group who are not there are missing from their class too.
   */
  private togetherWith(id: string) {
    const shared = this.profiles.filter(
      ({ groupIds, isAssumed }) => !isAssumed && groupIds.includes(id)
    )
    return new Set([id, ...shared.flatMap(({ groupIds }) => groupIds)])
  }

  private occupy({ placement }: BoardLesson, ids: string[]) {
    if (!placement) return
    const isWeekly = !this.isEveryWeek(placement.weeks)
    if (isWeekly && this.isOld) return this.leaveOut('weekly_hours')
    const table = isWeekly ? this.closedIn.get(placement.weeks)! : this.closed
    for (const id of ids) table.add(id, placement)
  }

  private isFixed({ isLocked, placement }: BoardLesson) {
    return isLocked && placement !== null
  }

  /**
   * The room that a lesson keeps: the one of a locked lesson, or one that was
   * chosen although it does not have the type of the lesson.
   */
  private keptRoom(lesson: BoardLesson): string | null {
    const { roomIds, roomTypeId } = lesson
    const [id] = roomIds
    if (!id) return null
    if (this.wantsAnyRoom(lesson) && !this.isFixed(lesson)) return null
    const typeIds = this.source.data.rooms.find((room) => room.id === id)?.typeIds ?? []
    const isFree = roomTypeId !== null && typeIds.includes(roomTypeId)
    return this.isFixed(lesson) || !isFree ? id : null
  }

  /**
   * A kept room that the type of the lesson does not give has a type of its own,
   * made for this request.
   */
  private typeNameOf(lesson: BoardLesson): string | null {
    const { roomTypeId } = lesson
    const kept = this.keptRoom(lesson)
    const isTyped = roomTypeId && (!kept || this.rooms.get(kept)?.typeIds.includes(roomTypeId))
    if (isTyped) return this.names.of('roomType', roomTypeId)
    if (kept) return this.names.of('keptRoom', kept)
    return this.wantsAnyRoom(lesson) ? this.names.of('anyRoom', 'any') : null
  }

  /**
   * A lesson that needs a room, whatever its type. A school without a single room of a
   * known size goes on as before: its lessons take none.
   */
  private wantsAnyRoom({ needsRoom, roomTypeId }: BoardLesson) {
    return (
      needsRoom &&
      roomTypeId === null &&
      [...this.rooms.values()].some((room) => this.isForAnybody(room))
    )
  }

  private isForAnybody({ isActive, capacity }: { isActive: boolean; capacity: number | null }) {
    return isActive && capacity !== null
  }

  private get pupilCount() {
    return this.profiles.reduce((sum, { size }) => sum + size, 0)
  }

  attendanceOf(groupIds: string[]) {
    return this.profiles
      .filter(({ isAssumed }) => !isAssumed)
      .filter((profile) => profile.groupIds.some((id) => groupIds.includes(id)))
      .reduce((sum, { size }) => sum + size, 0)
  }

  /**
   * Seats that the solver would keep for nobody.
   */
  private assumedFor(groupIds: string[]) {
    return this.profiles.filter(
      (profile) => profile.isAssumed && profile.groupIds.some((id) => groupIds.includes(id))
    ).length
  }

  /**
   * A room chosen by hand is large enough for its lessons: Gadia does not refuse
   * it, so the solver must not either.
   */
  private describeRooms() {
    const types = new Set(this.entries.flatMap(({ lesson }) => this.typeNameOf(lesson) ?? []))
    const withoutCapacity: string[] = []
    const mostAssumed = Math.max(
      0,
      ...this.entries.map(({ groupIds }) => this.assumedFor(groupIds))
    )
    const anyRoom = this.names.of('anyRoom', 'any')
    const rooms = [...this.rooms.values()].flatMap((room) => {
      const { isReal } = this.source
      const guests = this.entries.filter(({ lesson }) =>
        isReal ? lesson.roomIds.includes(room.id) : this.keptRoom(lesson) === room.id
      )
      const seatsOf = room.capacity ?? (isReal ? this.pupilCount : 0)
      const typeIds = room.typeIds
        .map((id) => this.names.of('roomType', id))
        .filter((name) => types.has(name))
      if (room.capacity === null && typeIds.length > 0) withoutCapacity.push(room.id)
      const own = this.names.of('keptRoom', room.id)
      if (types.has(own)) typeIds.push(own)
      if (types.has(anyRoom) && this.isForAnybody(room)) typeIds.push(anyRoom)
      if (typeIds.length === 0) return []
      const seats = guests.map(({ groupIds }) => this.attendanceOf(groupIds))
      return [{ room, typeIds, capacity: Math.max(seatsOf, ...seats) + mostAssumed }]
    })
    const siteIds = unique(rooms.map(({ room }) => room.siteId))
    const described = {
      sites: siteIds.map((id) => ({ id: this.names.of('site', id) })).toSorted(byId),
      travelTimes: this.describeTravels(siteIds),
      roomTypes: [...types].toSorted().map((id) => ({ id })),
      rooms: rooms
        .map(({ room, typeIds, capacity }) => ({
          id: this.names.of('room', room.id),
          siteId: this.names.of('site', room.siteId),
          capacity,
          typeIds: typeIds.toSorted(),
          unavailable: this.closedHours(room.id),
        }))
        .toSorted(byId),
    }
    return { described, withoutCapacity }
  }

  /**
   * The least time that a lesson of this school takes, wherever it is
   */
  private shortestLesson() {
    const { slots } = this.grid
    const count = Math.min(...this.entries.map(({ lesson }) => lesson.slotCount))
    const lengths = slots.flatMap(({ weekday, startMinute }) => {
      const endMinute = this.grid.endOf(weekday, startMinute, count)
      return endMinute === null ? [] : [endMinute - startMinute]
    })
    return Math.min(...lengths, ...(lengths.length > 0 ? [] : slots.map(lengthOf)))
  }

  /**
   * Every pair of sites has a time. The solver also counts it between two lessons
   * that have another one between them: it cannot be longer than a lesson.
   */
  private describeTravels(ownIds: string[]) {
    const siteIds = ownIds.toSorted((a, b) =>
      byId({ id: this.names.of('site', a) }, { id: this.names.of('site', b) })
    )
    const shortest = this.shortestLesson()
    return siteIds.flatMap((from, index) =>
      siteIds.slice(index + 1).map((to) => {
        const minutes = this.source.data.rules.travels
          .filter(
            ({ siteId, otherSiteId }) =>
              (siteId === from && otherSiteId === to) || (siteId === to && otherSiteId === from)
          )
          .reduce((longest, travel) => Math.max(longest, travel.minutes), 0)
        if (minutes > shortest) this.leaveOut('long_travel')
        const [first, second] = [from, to].map((id) => this.names.of('site', id)).toSorted()
        return {
          siteIds: [first, second] as [string, string],
          minutes: Math.min(minutes, shortest),
        }
      })
    )
  }

  /**
   * The parts of a course have different pupils: they are different courses for
   * the solver, which counts the lessons of a day by course.
   */
  private nameOfCourse({ courseId, groupIds }: Entry) {
    return this.names.of('course', [courseId, ...groupIds].join(' '))
  }

  private describeCourses() {
    const courses = new Map(
      this.entries.map((entry) => [this.nameOfCourse(entry), entry.lesson.subjectId])
    )
    return [...courses]
      .map(([id, subjectId]) => ({ id, subjectId: this.names.of('subject', subjectId) }))
      .toSorted(byId)
  }

  private describeSession(entry: Entry): SolverSession {
    const { lesson, groupIds, teacherIds } = entry
    const roomTypeId = this.typeNameOf(lesson)
    if (!roomTypeId && lesson.needsRoom) this.leaveOut('no_room')
    return {
      id: this.names.of('lesson', lesson.id),
      courseId: this.nameOfCourse(entry),
      teacherIds: teacherIds.map((id) => this.names.of('teacher', id)).toSorted(),
      groupIds: groupIds.map((id) => this.names.of('group', id)).toSorted(),
      slotCount: lesson.slotCount,
      frequency: this.frequencyOf(lesson),
      equipment: [],
      ...(roomTypeId && { roomTypeId }),
      ...(this.mayCrossRecess(lesson) && { mayCrossRecess: true }),
      ...(this.grid.startsAnywhere(lesson.slotCount) && { startsAnywhere: true }),
      ...(!this.isOld && { countedMinutes: lesson.countedMinutes }),
    }
  }

  /**
   * Somebody wanted the place of a locked lesson: it is not forbidden afterwards.
   */
  private mayCrossRecess(lesson: BoardLesson) {
    const { canCrossRecess, placement } = lesson
    if (!this.source.data.rules.protectsRecess) return false
    return (
      canCrossRecess ||
      (this.isFixed(lesson) && placement !== null && this.grid.crossesRecess(placement))
    )
  }

  private frequencyOf({ canChooseWeek, weeks }: BoardLesson): SolverFrequency {
    if (!canChooseWeek && this.isEveryWeek(weeks)) return { kind: 'everyWeek' }
    const weekIds = this.namesOfWeeks(canChooseWeek ? 3 : weeks)
    return { kind: 'oneWeek', weekIds }
  }

  private namesOfWeeks(weeks: WeekBits) {
    return this.weeks.filter((week) => (week & weeks) !== 0).map((week) => this.nameOfWeek(week))
  }

  private describePlaces(entries: Entry[]): SolverPlacement[] {
    const places = entries.flatMap(({ lesson }): SolverPlacement[] => {
      const { placement, roomIds } = lesson
      if (!placement || !this.grid.holds(placement, lesson.slotCount)) return []
      const day = this.grid.slots.filter(({ weekday }) => weekday === placement.weekday)
      const [roomId] = this.typeNameOf(lesson) ? roomIds : []
      return [
        {
          sessionId: this.names.of('lesson', lesson.id),
          dayId: this.names.of('day', String(placement.weekday)),
          firstSlot: day.findIndex(({ startMinute }) => startMinute === placement.startMinute),
          weekIds: this.namesOfWeeks(placement.weeks),
          ...(roomId && { roomId: this.names.of('room', roomId) }),
        },
      ]
    })
    return places.toSorted((a, b) => byId({ id: a.sessionId }, { id: b.sessionId }))
  }

  private describeLinks() {
    const lessons = new Map(this.entries.map(({ lesson }) => [lesson.id, lesson]))
    const alignments: SolverSessionSet[] = []
    const sequences: SolverSessionSet[] = []
    const pairs = this.isOld ? [] : this.personal.listPairs()
    for (const link of this.source.data.links) {
      const own = this.isOld ? null : this.personal.listLinkPairs(link)
      if (own) {
        if (link.isRequired) pairs.push(...own)
        continue
      }
      const isKnown = link.isRequired && (link.kind === 'together' || link.kind === 'follow')
      const parts = isKnown
        ? link.kind === 'together'
          ? this.splitTogether(link, lessons)
          : this.splitFollow(link, lessons)
        : []
      const sets = parts
        .filter((ids) => ids.length > 1)
        .map((ids, index) => ({
          id: this.names.of('link', `${link.id} ${index}`),
          sessionIds: ids.map((id) => this.names.of('lesson', id)),
        }))
      if (parts.length !== 1 || sets.length !== 1) this.leaveOut('link')
      if (link.kind === 'together') alignments.push(...sets)
      else sequences.push(...sets)
    }
    return {
      alignments: alignments
        .map(({ id, sessionIds }) => ({ id, sessionIds: sessionIds.toSorted() }))
        .toSorted(byId),
      sequences: sequences.toSorted(byId),
      ...(pairs.length > 0 && {
        relations: pairs
          .map(({ kind, lessonIds: [first, second] }) => ({
            id: this.names.of('relation', [kind, first, second].join(' ')),
            kind,
            sessionIds: [this.names.of('lesson', first), this.names.of('lesson', second)] as [
              string,
              string,
            ],
          }))
          .filter(({ id }, index, all) => all.findIndex((other) => other.id === id) === index)
          .toSorted(byId),
      }),
    }
  }

  /**
   * The solver wants the very same weeks, when Gadia accepts a lesson of every
   * week with one of a single week.
   */
  private splitTogether({ lessonIds }: Link, lessons: Map<string, BoardLesson>) {
    const members = lessonIds.flatMap((id) => lessons.get(id) ?? [])
    const isWhole = (lesson: BoardLesson) => this.frequencyOf(lesson).kind === 'everyWeek'
    return [members.filter(isWhole), members.filter((lesson) => !isWhole(lesson))]
      .filter((part) => part.length > 0)
      .map((part) => part.map(({ id }) => id))
  }

  /**
   * Two lessons that may not have the same week do not have to follow each other.
   */
  private splitFollow({ lessonIds }: Link, lessons: Map<string, BoardLesson>) {
    const parts: string[][] = []
    let former: BoardLesson | undefined
    for (const id of lessonIds) {
      const lesson = lessons.get(id)
      const isTied =
        former &&
        lesson &&
        !former.canChooseWeek &&
        !lesson.canChooseWeek &&
        former.weeks === lesson.weeks
      if (isTied) parts.at(-1)!.push(id)
      else parts.push([id])
      former = lesson
    }
    return parts
  }

  private describeLimits(): SolverLimits {
    const { rules } = this.source.data
    const { lunch } = rules
    const lunchLimit = lunch?.isRequired && {
      fromMinute: lunch.startMinute,
      toMinute: lunch.endMinute,
      freeMinutes: lunch.freeMinutes,
    }
    if (!this.isOld) return lunchLimit ? { lunch: lunchLimit } : {}
    const daily = (audience: 'teacher' | 'class', kind: 'day_minutes' | 'day_span') => {
      const ids =
        audience === 'teacher'
          ? this.teacherIds.map((id) => [id])
          : this.profiles.map(({ groupIds }) => groupIds)
      return this.soften(
        loosest(ids.map((own) => requiredLimit(rules.limits, audience, kind, own)))
      )
    }
    return Object.fromEntries(
      Object.entries({
        teacherSlotsPerDay: this.slotsWithin(daily('teacher', 'day_minutes')),
        teacherSpanMinutes: daily('teacher', 'day_span'),
        profileSlotsPerDay: this.slotsWithin(daily('class', 'day_minutes')),
        profileSpanMinutes: daily('class', 'day_span'),
        courseSessionsPerDay: this.courseLimit(),
        lunch: lunchLimit || null,
      }).filter(([, value]) => value !== null)
    )
  }

  private soften({ value, isLoosened }: SoftLimit) {
    if (isLoosened) this.leaveOut('own_limit')
    return value
  }

  /**
   * The solver counts slots, and Gadia the minutes of each lesson. The slot that
   * counts the least gives how many can fit.
   */
  private slotsWithin(minutes: number | null) {
    if (minutes === null) return null
    const least = Math.min(
      ...this.entries.map(({ lesson }) => lesson.countedMinutes / lesson.slotCount)
    )
    if (least > 0) return Math.floor(minutes / least)
    this.leaveOut('day_minutes')
    return null
  }

  private courseLimit() {
    const { subjectLimits } = this.source.data.rules
    const counts = new Map<string, number>()
    for (const entry of this.entries) {
      const name = this.nameOfCourse(entry)
      counts.set(name, (counts.get(name) ?? 0) + 1)
    }
    const repeated = this.entries.filter((entry) => counts.get(this.nameOfCourse(entry))! > 1)
    const limit = loosest(
      repeated.map(({ lesson, groupIds }) =>
        requiredDayLessons(subjectLimits, lesson.subjectId, groupIds)
      )
    )
    const isExact =
      !limit.isLoosened && subjectLimits.every(({ dayMinutes }) => dayMinutes === null)
    if (!isExact) this.leaveOut('subject_day')
    return limit.value
  }

  /**
   * Rules that an older solver never receives, whatever the lessons.
   */
  private countRules() {
    if (!this.isOld) return
    const { limits, gaps, lunch } = this.source.data.rules
    const valued = limits.filter(({ value }) => value !== null)
    const isHalfDay = ({ kind }: { kind: string }) => HALF_DAY_KINDS.has(kind)
    this.leaveOut('half_days', valued.filter(isHalfDay).length)
    this.leaveOut(
      'wished_limit',
      valued.filter((limit) => !limit.isRequired && !isHalfDay(limit)).length
    )
    this.leaveOut('subject_gap', gaps.length)
    if (lunch && !lunch.isRequired) this.leaveOut('wished_lunch')
  }

  /**
   * What the calculation is about, to tell later what has changed since.
   */
  private takeFingerprints(): Fingerprints {
    const { data, rooms } = this.source
    const lessons = [...this.entries, ...this.offGrid].map(({ lesson, ...people }) => {
      const { id, isLocked, placement, roomIds, goneTeacherIds, ...rest } = lesson
      const kept = this.isFixed(lesson) ? { placement, roomIds } : null
      return [id, digest([rest, people, kept])] as const
    })
    const seats = rooms.map(({ id, capacity, isActive }) => [id, capacity, isActive])
    const lists = [data.slots, ...Object.values(data.rules), data.links, seats, this.profiles]
    const others = digest(lists.map((list) => [list].flat().map(digest).toSorted()))
    return { lessons: Object.fromEntries(lessons), others }
  }

  private findMissing(withoutCapacity: string[]): Missing[] {
    const { data } = this.source
    const locked = new Set(
      data.lessons.filter((lesson) => this.isFixed(lesson)).map(({ id }) => id)
    )
    const clashing = new WeekBoard(data)
      .check()
      .filter(
        ({ level, lessonIds }) => level === 'conflict' && lessonIds.every((id) => locked.has(id))
      )
    const gone = data.lessons.filter(({ goneTeacherIds }) => goneTeacherIds.length > 0)
    const found: Missing[] = [
      { code: 'teacher_gone', ids: gone.map(({ id }) => id) },
      { code: 'locks_clash', ids: unique(clashing.flatMap(({ lessonIds }) => lessonIds)) },
      { code: 'room_capacity', ids: withoutCapacity },
      { code: 'group_size', ids: this.missingSizes },
    ]
    return [
      ...(data.slots.length === 0 ? [{ code: 'no_slots' as const, ids: [] }] : []),
      ...(this.entries.length === 0 ? [{ code: 'no_lessons' as const, ids: [] }] : []),
      ...found.filter(({ ids }) => ids.length > 0),
    ]
  }
}
