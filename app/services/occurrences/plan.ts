import { DateTime } from 'luxon'
import type { WeekLetter } from '#models/week_kind'

export interface SchoolTime {
  day: string
  minute: number
}

/**
 * A placed lesson of a published timetable
 */
export interface TypicalLesson {
  id: string
  originId: string
  timetableId: string
  courseId: string
  subjectId: string
  countedMinutes: number
  weekday: number
  startMinute: number
  endMinute: number
  week: WeekLetter | null
  isRoomPending: boolean
  groupIds: string[]
  roomIds: string[]
  teachersOn: (day: string) => string[]
}

export interface Version {
  startsOn: string
  endsOn: string
  lessons: TypicalLesson[]
}

export interface Calendar {
  closures: { startsOn: string; endsOn: string }[]
  letters: Map<string, WeekLetter>
}

export interface PlannedOccurrence {
  timetableId: string
  lessonId: string
  originId: string
  courseId: string
  subjectId: string
  countedMinutes: number
  plannedOn: string
  plannedStartMinute: number
  plannedEndMinute: number
  heldOn: string
  startMinute: number
  endMinute: number
  isCancelled: boolean
  isMoved: boolean
  hasOwnTeachers: boolean
  hasOwnGroups: boolean
  hasOwnRooms: boolean

  /**
   * The room is kept, but nobody is told which one yet
   */
  isRoomPending: boolean

  /**
   * The lesson that has its pupils instead
   */
  replacedById: string | null
  teacherIds: string[]

  /**
   * Those that somebody else takes the place of
   */
  replacedTeacherIds: string[]
  groupIds: string[]
  roomIds: string[]
}

/**
 * What the timetable expects. Its teachers depend on the day, which a change can
 * move.
 */
export interface ExpectedOccurrence extends PlannedOccurrence {
  teachersOn: (day: string) => string[]
}

export interface StoredOccurrence extends PlannedOccurrence {
  id: string
  version: number
}

/**
 * Any lesson that takes place: an extra one has no timetable
 */
export type HeldOccurrence = Omit<StoredOccurrence, 'timetableId' | 'lessonId' | 'courseId'> &
  Pick<Nullable<StoredOccurrence>, 'timetableId' | 'lessonId' | 'courseId'> & { isExtra: boolean }

type Nullable<Row> = { [Name in keyof Row]: Row[Name] | null }

export interface OccurrencePlan {
  created: PlannedOccurrence[]
  updated: StoredOccurrence[]
  removed: StoredOccurrence[]

  /**
   * Changed by hand, for a lesson that no longer takes place at this time
   */
  lost: StoredOccurrence[]

  /**
   * Those to come, once the plan is applied
   */
  upcoming: PlannedOccurrence[]
}

const readDay = (day: string) => DateTime.fromISO(day, { zone: 'utc' })

const keyOf = ({ originId, plannedOn }: PlannedOccurrence) => `${originId} ${plannedOn}`

/**
 * What has begun never changes again.
 */
export const hasBegun = (
  { heldOn, startMinute }: { heldOn: string; startMinute: number },
  now: SchoolTime
) => heldOn < now.day || (heldOn === now.day && startMinute <= now.minute)

export const isChanged = (
  one: Pick<
    PlannedOccurrence,
    'isCancelled' | 'isMoved' | 'hasOwnTeachers' | 'hasOwnGroups' | 'hasOwnRooms'
  >
) => one.isCancelled || one.isMoved || one.hasOwnTeachers || one.hasOwnGroups || one.hasOwnRooms

/**
 * Lists the lessons of the typical weeks between their days, without the closed
 * ones.
 */
export function listPlanned(
  versions: Version[],
  { closures, letters }: Calendar,
  from: string
): ExpectedOccurrence[] {
  return versions.flatMap((version) => {
    const first = version.startsOn > from ? version.startsOn : from
    const found: ExpectedOccurrence[] = []
    const last = readDay(version.endsOn)
    for (let date = readDay(first); date <= last; date = date.plus({ days: 1 })) {
      const day = date.toISODate()!
      if (closures.some(({ startsOn, endsOn }) => startsOn <= day && day <= endsOn)) continue
      const letter = letters.get(date.startOf('week').toISODate()!)
      const lessons = version.lessons.filter(
        ({ weekday, week }) => weekday === date.weekday && (week === null || week === letter)
      )
      for (const { id, week, weekday, teachersOn, startMinute, endMinute, ...rest } of lessons) {
        found.push({
          ...rest,
          lessonId: id,
          plannedOn: day,
          plannedStartMinute: startMinute,
          plannedEndMinute: endMinute,
          heldOn: day,
          startMinute,
          endMinute,
          isCancelled: false,
          isMoved: false,
          hasOwnTeachers: false,
          hasOwnGroups: false,
          hasOwnRooms: false,
          replacedById: null,
          teacherIds: teachersOn(day),
          replacedTeacherIds: [],
          teachersOn,
        })
      }
    }
    return found
  })
}

/**
 * Keeps the parts that somebody has changed, and takes the others from the
 * timetable.
 */
function mergeChanges(
  { teachersOn, ...planned }: ExpectedOccurrence,
  stored: StoredOccurrence
): StoredOccurrence {
  const { id, version, isCancelled, isMoved, hasOwnTeachers, hasOwnGroups, hasOwnRooms } = stored
  const { heldOn, startMinute, endMinute } = isMoved ? stored : planned
  return {
    ...planned,
    id,
    version,
    isCancelled,
    isMoved,
    heldOn,
    startMinute,
    endMinute,
    hasOwnTeachers,
    hasOwnGroups,
    hasOwnRooms,
    teacherIds: hasOwnTeachers ? stored.teacherIds : teachersOn(heldOn),
    replacedTeacherIds: stored.replacedTeacherIds,
    groupIds: hasOwnGroups ? stored.groupIds : planned.groupIds,
    roomIds: hasOwnRooms ? stored.roomIds : planned.roomIds,
    isRoomPending: hasOwnRooms ? stored.isRoomPending : planned.isRoomPending,
    replacedById: stored.replacedById,
  }
}

const NAMES = [
  'timetableId',
  'lessonId',
  'courseId',
  'subjectId',
  'countedMinutes',
  'plannedStartMinute',
  'plannedEndMinute',
  'heldOn',
  'startMinute',
  'endMinute',
  'isCancelled',
  'isMoved',
  'hasOwnTeachers',
  'hasOwnGroups',
  'hasOwnRooms',
  'isRoomPending',
  'replacedById',
] as const

const isSameSet = (one: string[], other: string[]) =>
  one.length === other.length && one.toSorted().join() === other.toSorted().join()

const isSame = (one: PlannedOccurrence, other: PlannedOccurrence) =>
  NAMES.every((name) => one[name] === other[name]) &&
  isSameSet(one.teacherIds, other.teacherIds) &&
  isSameSet(one.groupIds, other.groupIds) &&
  isSameSet(one.roomIds, other.roomIds)

/**
 * The pupils of a lesson who were sent to one that no longer takes place have their own again.
 */
const giveBack = (one: StoredOccurrence, lostIds: Set<string>): StoredOccurrence =>
  one.replacedById !== null && lostIds.has(one.replacedById)
    ? { ...one, isCancelled: false, replacedById: null }
    : one

/**
 * Compares what the timetables expect with what is stored, and tells what to
 * write. A row keeps its identifier for as long as its lesson takes place on the
 * same day.
 */
export function planOccurrences(
  planned: ExpectedOccurrence[],
  stored: StoredOccurrence[],
  now: SchoolTime
): OccurrencePlan {
  const left = new Map(planned.map((one) => [keyOf(one), one]))
  const kept: { merged: StoredOccurrence; former: StoredOccurrence }[] = []
  const plan: OccurrencePlan = { created: [], updated: [], removed: [], lost: [], upcoming: [] }
  for (const former of stored) {
    const key = keyOf(former)
    const next = left.get(key)
    if (hasBegun(former, now)) {
      left.delete(key)
      continue
    }
    const isKept =
      next?.plannedStartMinute === former.plannedStartMinute &&
      next.plannedEndMinute === former.plannedEndMinute
    if (isChanged(former) && !isKept) plan.lost.push(former)
    if (!next || (!isKept && hasBegun(next, now))) {
      if (!isChanged(former)) plan.removed.push(former)
      left.delete(key)
      continue
    }
    left.delete(key)
    const merged = isKept
      ? mergeChanges(next, former)
      : { ...next, id: former.id, version: former.version }
    kept.push({ merged, former })
  }
  const lostIds = new Set(plan.lost.map(({ id }) => id))
  for (const { merged, former } of kept) {
    const known = giveBack(merged, lostIds)
    plan.upcoming.push(known)
    if (!isSame(known, former)) plan.updated.push(known)
  }
  plan.created = [...left.values()].filter((one) => !hasBegun(one, now))
  plan.upcoming.push(...plan.created)
  return plan
}
