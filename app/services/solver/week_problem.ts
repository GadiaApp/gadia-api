import { DateTime } from 'luxon'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type { SolverDaySlots } from '#contracts/solver'
import { LessonBegun, LessonNotFound } from '#exceptions/day_exceptions'
import { InvalidPlace } from '#exceptions/timetable_exceptions'
import Group from '#models/group'
import Lesson from '#models/lesson'
import Room from '#models/room'
import SchoolYear from '#models/school_year'
import { schoolTime } from '#services/calendar'
import { grantsOver } from '#services/day_changes/reach'
import DaySnapshot from '#services/day_changes/snapshot'
import type { Slot } from '#services/day_grid'
import { findClashes } from '#services/occurrences/clashes'
import { hasBegun, type HeldOccurrence } from '#services/occurrences/plan'
import type { Rights } from '#services/rights_service'
import DraftProblem, { type ProblemSource } from '#services/solver/draft_problem'
import { listActors } from '#services/week_board/actors'
import WeekBoard from '#services/week_board/board'
import { loadEnrolments, loadRooms, loadRules } from '#services/week_board/load'
import type { BoardData, BoardLesson, Rules, TargetedHours } from '#services/week_board/types'

const LETTER_BITS = { a: 1, b: 2 } as const

const dateOf = (day: string) => DateTime.fromISO(day, { zone: 'utc' })
const weekdayOf = (day: string) => dateOf(day).weekday
const targetsOf = ({ teacherIds, groupIds, roomIds }: HeldOccurrence) => [
  ...teacherIds,
  ...groupIds,
  ...roomIds,
]

/**
 * Takes away the rules that a week already breaks: something else was decided,
 * and a repair must not undo it.
 */
function keepRespected(data: BoardData): Rules {
  const { rules } = data
  const broken = new Set(
    new WeekBoard(data)
      .check()
      .filter(({ level }) => level === 'required')
      .map(({ code }) => code)
  )
  return {
    ...rules,
    limits: rules.limits.filter(({ kind }) => !broken.has(kind)),
    subjectLimits: broken.has('subject_day') ? [] : rules.subjectLimits,
    lunch: broken.has('lunch') ? null : rules.lunch,
    protectsRecess: rules.protectsRecess && !broken.has('recess'),
    travels: broken.has('travel') ? [] : rules.travels,
  }
}

/**
 * Keeps the lessons that can take place together. The others were accepted in
 * spite of a conflict, that the solver would try to solve.
 */
function withoutClashes(lessons: HeldOccurrence[], snapshot: DaySnapshot) {
  const kept: HeldOccurrence[] = []
  for (const lesson of lessons) {
    const isAlone = kept.every(
      (other) => findClashes(lesson, other, snapshot.sharesPupils).length === 0
    )
    if (isAlone) kept.push(lesson)
  }
  return kept
}

/**
 * How many slots of its day an extra lesson takes: it has no typical one to tell it
 */
function countSlots({ heldOn, startMinute, endMinute }: HeldOccurrence, { grid }: DaySnapshot) {
  const weekday = weekdayOf(heldOn)
  const taken = grid.slots.filter(
    (slot) =>
      slot.weekday === weekday && slot.startMinute < endMinute && startMinute < slot.endMinute
  )
  return Math.max(1, taken.length)
}

/**
 * Says a real week in the words of the solver, as a timetable of a single week.
 * Only the days to come leave. The lessons to move have no place, and those that
 * nobody may touch are locked.
 */
export async function readWeek(
  day: string,
  lessonIds: string[],
  rights: Rights,
  client: QueryClientContract,
  isOld = false
) {
  const now = schoolTime()
  const monday = dateOf(day).startOf('week')
  const days = { from: monday.toISODate()!, to: monday.plus({ days: 6 }).toISODate()! }
  const year = await SchoolYear.query({ client })
    .where('startsOn', '<=', day)
    .where('endsOn', '>=', day)
    .first()
  if (!year) throw new LessonNotFound()
  const snapshot = await DaySnapshot.load(year.id, days, client)
  const groupRows = await Group.query({ client }).where({ schoolYearId: year.id })
  const groups = new Map(groupRows.map((group) => [group.id, group]))
  const canChange = (lesson: HeldOccurrence) =>
    grantsOver(
      rights,
      lesson.groupIds.map((id) => groups.get(id)!)
    ).length > 0

  const byId = new Map(snapshot.lessons.map((lesson) => [lesson.id, lesson]))
  const chosen = lessonIds.map((id) => {
    const lesson = byId.get(id)
    if (!lesson || !canChange(lesson)) throw new LessonNotFound()
    if (hasBegun(lesson, now)) throw new LessonBegun()
    return lesson
  })
  const dayOf = (weekday: number) => monday.plus({ days: weekday - 1 }).toISODate()!
  const isOffered = (heldOn: string) => heldOn >= now.day && snapshot.isOpen(heldOn)
  const slots = snapshot.grid.slots.filter(({ weekday }) => isOffered(dayOf(weekday)))
  if (slots.length === 0) throw new InvalidPlace()
  const others = snapshot.lessons.filter(
    ({ id, heldOn }) => isOffered(heldOn) && !lessonIds.includes(id)
  )
  const kept = withoutClashes(others, snapshot)
  const lessons = [...chosen, ...kept]

  const models = await Lesson.query({ client }).whereIn(
    'id',
    lessons.flatMap(({ lessonId }) => lessonId ?? [])
  )
  const typical = new Map(models.map((lesson) => [lesson.id, lesson]))
  const patternOf = (lesson: HeldOccurrence) =>
    typical.get(lesson.lessonId ?? '') ?? {
      slotCount: countSlots(lesson, snapshot),
      roomTypeId: null,
      canCrossRecess: true,
    }
  const isKept = new Set(kept.map(({ id }) => id))
  const boardLessons = lessons.map((lesson): BoardLesson => {
    const { slotCount, roomTypeId, canCrossRecess } = patternOf(lesson)
    const { startMinute, endMinute, roomIds } = lesson
    const place = { weekday: weekdayOf(lesson.heldOn), startMinute, endMinute }
    const isLocked =
      isKept.has(lesson.id) &&
      (hasBegun(lesson, now) ||
        !canChange(lesson) ||
        roomIds.length > 1 ||
        !snapshot.grid.holds(place, slotCount) ||
        targetsOf(lesson).some((id) => snapshot.isClosed(id, lesson)))
    return {
      id: lesson.id,
      subjectId: lesson.subjectId,
      slotCount,
      countedMinutes: lesson.countedMinutes,
      roomTypeId: roomIds.length > 0 ? roomTypeId : null,
      canCrossRecess,
      needsRoom: false,
      roomIds,
      goneTeacherIds: [],
      isLocked,
      placement: isKept.has(lesson.id) ? { ...place, weeks: 3 } : null,
      canChooseWeek: false,
      weeks: 3,
    }
  })

  const rooms = await loadRooms(new Set(lessons.flatMap(({ roomIds }) => roomIds)), client)
  const rules = await loadRules(year.id, client)
  const letter = snapshot.letterOf(days.from)
  const bits = letter && LETTER_BITS[letter]
  const hidden = others.filter(({ id }) => !isKept.has(id))
  const closed = listClosed({ kept, hidden, lessons, rooms, slots, snapshot, dayOf })
  const wished = rules.unavailabilities.filter(
    ({ isRequired, weeks }) => !isRequired && (weeks === 3 || weeks === bits)
  )
  const period = { schoolYearId: year.id, startsOn: days.from, endsOn: days.to }
  const people = lessons.map(({ id, courseId, groupIds, roomIds, teacherIds }) => ({
    id,
    courseId: courseId ?? id,
    groupIds,
    roomIds,
    teacherIds,
  }))
  const teachings = lessons.flatMap(({ id, courseId, teacherIds }) =>
    teacherIds.map((ownerId) => ({
      ownerId,
      linkedId: courseId ?? id,
      startsOn: days.from,
      endsOn: days.to,
    }))
  )
  const enrolments = await loadEnrolments(period, client)
  const data: BoardData = {
    slots,
    lessons: boardLessons,
    actors: listActors(period, people, { enrolments, teachings }),
    rooms,
    rules: {
      ...rules,
      gaps: [],
      unavailabilities: [...closed, ...wished.map((hours) => ({ ...hours, weeks: 3 as const }))],
    },
    links: [],
  }
  const source: ProblemSource = {
    day,
    data: { ...data, rules: keepRespected(data) },
    people,
    enrolments,
    teachings,
    rooms: await Room.query({ client }),
    groups: [...groups.values()],
    isReal: true,
  }
  const draft = new DraftProblem(source, isOld)
  const built = draft.build()
  return {
    problem: built.problem,
    names: built.names,
    stepsPerHour: built.stepsPerHour,
    currentTimetable: built.previousTimetable,
    pastSlots: listPast(slots, now, dayOf, (weekday) => built.names.of('day', String(weekday))),
    lessons: byId,
    snapshot,
    dayOf,
    pupilsOf: (groupIds: string[]) => draft.attendanceOf(groupIds),
  }
}

interface Hours {
  kept: HeldOccurrence[]

  /**
   * They take place, but the solver does not know them
   */
  hidden: HeldOccurrence[]
  lessons: HeldOccurrence[]
  rooms: { id: string }[]
  slots: Slot[]
  snapshot: DaySnapshot
  dayOf: (weekday: number) => string
}

/**
 * Hours when somebody, some pupils or a room are not there, or are in a lesson
 * that the solver does not know. A lesson that stays there in spite of it already
 * takes this time.
 */
function listClosed(hours: Hours): TargetedHours[] {
  const { kept, hidden, lessons, rooms, slots, snapshot, dayOf } = hours
  const groupIds = new Set(lessons.flatMap((lesson) => lesson.groupIds))
  const targets = new Set([...lessons.flatMap(targetsOf), ...rooms.map(({ id }) => id)])
  return slots.flatMap(({ weekday, startMinute, endMinute }) => {
    const moment = { heldOn: dayOf(weekday), startMinute, endMinute }
    const isThen = (lesson: HeldOccurrence) =>
      lesson.heldOn === moment.heldOn &&
      lesson.startMinute < endMinute &&
      startMinute < lesson.endMinute
    const keptThen = kept.filter(isThen)
    const hiddenThen = hidden.filter(isThen)
    const isIn = (targetId: string, lesson: HeldOccurrence) => targetsOf(lesson).includes(targetId)
    const isBusy = (targetId: string, lesson: HeldOccurrence) =>
      isIn(targetId, lesson) ||
      (groupIds.has(targetId) && snapshot.sharesPupils([targetId], lesson.groupIds, moment.heldOn))
    const isHidden = (targetId: string) =>
      hiddenThen.some((lesson) => isBusy(targetId, lesson)) &&
      !keptThen.some((lesson) => isBusy(targetId, lesson))
    return [...targets].flatMap((targetId): TargetedHours[] => {
      if (keptThen.some((lesson) => isIn(targetId, lesson))) return []
      if (!snapshot.isClosed(targetId, moment) && !isHidden(targetId)) return []
      return [{ targetId, weekday, startMinute, endMinute, weeks: 3, isRequired: true }]
    })
  })
}

function listPast(
  slots: Slot[],
  now: ReturnType<typeof schoolTime>,
  dayOf: (weekday: number) => string,
  nameOfDay: (weekday: number) => string
): SolverDaySlots[] {
  const days = Map.groupBy(slots, ({ weekday }) => weekday)
  return [...days].flatMap(([weekday, day]) => {
    const past = day.flatMap(({ startMinute }, rank) =>
      hasBegun({ heldOn: dayOf(weekday), startMinute }, now) ? [rank] : []
    )
    return past.length > 0 ? [{ dayId: nameOfDay(weekday), slots: past }] : []
  })
}
