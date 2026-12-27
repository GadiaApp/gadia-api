import type Calculation from '#models/calculation'
import DayGrid from '#services/day_grid'
import { readProblem } from '#services/solver/draft_check'
import type { Fingerprints, ProblemSource } from '#services/solver/draft_problem'
import type { FoundPlaces } from '#services/solver/found_grid'
import GridMeter from '#services/solver/grid_figures'
import { listActors } from '#services/week_board/actors'
import WeekBoard from '#services/week_board/board'
import type { BoardLesson, Issue, IssueLevel, Placement } from '#services/week_board/types'

export interface Move {
  placement: Placement | null
  roomIds: string[]
}

const BITS = { a: 1, b: 2 } as const

/**
 * What the lessons of a draft become with the timetable that was found. A lesson
 * that somebody locked, removed or changed since then is left as it is.
 */
export function planMoves(
  lessons: BoardLesson[],
  grid: DayGrid,
  roomIds: Set<string>,
  { placed, unplacedIds }: FoundPlaces
) {
  const found = new Map(placed.map((place) => [place.lessonId, place]))
  const unplaced = new Set(unplacedIds)
  const moves = new Map<string, Move>()
  for (const lesson of lessons) {
    if (lesson.isLocked && lesson.placement) continue
    if (unplaced.has(lesson.id)) moves.set(lesson.id, { placement: null, roomIds: lesson.roomIds })
    const place = found.get(lesson.id)
    if (!place || (place.week !== null) !== lesson.canChooseWeek) continue
    const { weekday, startMinute, week, roomId } = place
    const endMinute = grid.endOf(weekday, startMinute, lesson.slotCount)
    if (endMinute === null || (roomId && !roomIds.has(roomId))) continue
    const weeks = week ? BITS[week] : lesson.weeks
    moves.set(lesson.id, {
      placement: { weekday, startMinute, endMinute, weeks },
      roomIds: roomId ? [roomId] : [],
    })
  }
  return moves
}

/**
 * What has changed in the draft and in the school since the calculation started.
 */
function findChanges(former: Fingerprints, current: Fingerprints) {
  const before = Object.keys(former.lessons)
  const after = Object.keys(current.lessons)
  const kept = after.filter((id) => former.lessons[id] !== undefined)
  return {
    addedCount: after.length - kept.length,
    removedCount: before.length - kept.length,
    changedCount: kept.filter((id) => former.lessons[id] !== current.lessons[id]).length,
    hasOtherChanges: former.others !== current.others,
  }
}

export function countLevels(issues: Issue[]) {
  const count = (level: IssueLevel) => issues.filter((issue) => issue.level === level).length
  return { conflict: count('conflict'), required: count('required'), wished: count('wished') }
}

/**
 * What a draft becomes with other places, and every rule of Gadia that is then
 * broken.
 */
export function tryPlaces(
  period: { startsOn: string; endsOn: string },
  { data, people, enrolments, teachings, rooms }: ProblemSource,
  places: FoundPlaces
) {
  const known = new Set(rooms.map(({ id }) => id))
  const moves = planMoves(data.lessons, new DayGrid(data.slots), known, places)
  const lessons = data.lessons.map((lesson) => ({ ...lesson, ...moves.get(lesson.id) }))
  const moved = people.map((one) => ({
    ...one,
    roomIds: moves.get(one.id)?.roomIds ?? one.roomIds,
  }))
  const actors = listActors(period, moved, { enrolments, teachings })
  return { lessons, issues: new WeekBoard({ ...data, lessons, actors }).check() }
}

const isSamePlace = (a: Placement | null, b: Placement | null) =>
  a?.weekday === b?.weekday && a?.startMinute === b?.startMinute && a?.weeks === b?.weeks

/**
 * Compares the draft as it is now with what it would become. Every rule of Gadia
 * is checked again: the solver does not know them all.
 * Classes without a lesson are not told.
 */
export async function compareResult({ timetableId, places, fingerprints }: Calculation) {
  const { timetable, source, draft } = await readProblem(timetableId)
  const { data, people, rooms, groups } = source
  const grid = new DayGrid(data.slots)
  const { lessons, issues } = tryPlaces(
    timetable,
    source,
    places ?? { placed: [], unplacedIds: [] }
  )

  const entries = [...draft.entries, ...draft.offGrid]
  const meterOf = (list: BoardLesson[]) =>
    new GridMeter(entries, draft.profiles, new Map(list.map((one) => [one.id, one.placement])), {
      grid,
      lunch: data.rules.lunch,
    })
  const former = meterOf(data.lessons)
  const next = meterOf(lessons)
  const teacherIds = [...new Set(entries.flatMap((entry) => entry.teacherIds))]
  const seats = new Map(rooms.map(({ id, capacity }) => [id, capacity]))
  const crowded = lessons.filter(({ roomIds }, index) => {
    const counts = roomIds.map((id) => seats.get(id) ?? null)
    const isKnown = counts.length > 0 && counts.every((count) => count !== null)
    const total = counts.reduce<number>((sum, count) => sum + (count ?? 0), 0)
    return isKnown && total < draft.attendanceOf(people[index].groupIds)
  })
  const before = new Map(data.lessons.map((lesson) => [lesson.id, lesson]))
  const movedIds = new Set(
    lessons
      .filter(({ id, placement }) => !isSamePlace(placement, before.get(id)!.placement))
      .map(({ id }) => id)
  )
  const moved = entries.filter(({ lesson }) => movedIds.has(lesson.id))
  const attended = (classId: string) =>
    new Set(
      draft.profiles
        .filter(({ groupIds }) => groupIds.includes(classId))
        .flatMap(({ groupIds }) => groupIds)
    )
  const taught = new Set(draft.profiles.flatMap(({ groupIds }) => groupIds))
  return {
    changes: findChanges(fingerprints, draft.build().fingerprints),
    before: {
      ...former.measureAll(teacherIds),
      issues: countLevels(new WeekBoard(data).check()),
    },
    after: { ...next.measureAll(teacherIds), issues: countLevels(issues) },
    movedCount: movedIds.size,
    classes: groups
      .filter(({ id, kind }) => kind === 'class' && taught.has(id))
      .map(({ id }) => {
        const own = attended(id)
        return {
          id,
          movedCount: moved.filter((entry) => entry.groupIds.some((one) => own.has(one))).length,
          before: former.measureClass(id),
          after: next.measureClass(id),
        }
      }),
    teachers: teacherIds.map((id) => ({
      id,
      movedCount: moved.filter((entry) => entry.teacherIds.includes(id)).length,
      before: former.measureTeacher(id),
      after: next.measureTeacher(id),
    })),
    issues,
    crowdedLessonIds: crowded.map(({ id }) => id),
    lessons: lessons.map(({ id, placement, roomIds }) => ({
      id,
      weekday: placement?.weekday ?? null,
      startMinute: placement?.startMinute ?? null,
      endMinute: placement?.endMinute ?? null,
      week: placement && placement.weeks !== 3 ? (['a', 'b'] as const)[placement.weeks - 1] : null,
      roomIds,
    })),
  }
}
