import type { SolverPlacement, SolverProblem } from '#contracts/solver'
import { InvalidGrid } from '#exceptions/solver_exceptions'
import type { WeekLetter } from '#models/week_kind'
import type SolverNames from '#services/solver/solver_names'

export interface FoundPlace {
  lessonId: string
  weekday: number
  startMinute: number

  /**
   * Only for a lesson every other week whose week was free
   */
  week: WeekLetter | null
  roomId: string | null
}

export interface FoundPlaces {
  placed: FoundPlace[]

  /**
   * Lessons that were sent and have no place
   */
  unplacedIds: string[]
}

const LETTERS: Record<string, WeekLetter> = { 1: 'a', 2: 'b' }

function assertValid(isValid: unknown): asserts isValid {
  if (!isValid) throw new InvalidGrid()
}

/**
 * Reads the timetable of the solver without believing it: every lesson is one
 * that was sent, once, on the grid, at a time and in a room that it accepts, and
 * nobody is in two places. It knows nothing of how the solver works.
 */
export function readGrid(
  problem: SolverProblem,
  placements: SolverPlacement[],
  names: SolverNames
): FoundPlaces {
  const sessions = new Map(problem.sessions.map((session) => [session.id, session]))
  const days = new Map(problem.days.map((day) => [day.id, day]))
  const rooms = new Map(problem.rooms.map((room) => [room.id, room]))
  const locks = new Map(problem.locks.map((lock) => [lock.sessionId, lock]))
  const cycle = new Set(problem.cycle.map(({ id }) => id))
  const pupilsOf = Map.groupBy(
    problem.profiles.flatMap(({ id, groupIds }) => groupIds.map((groupId) => ({ id, groupId }))),
    ({ groupId }) => groupId
  )
  const seen = new Set<string>()
  const taken = new Set<string>()

  const placed = placements.map((placement): FoundPlace => {
    const { sessionId, dayId, firstSlot, weekIds, roomId = null } = placement
    const session = sessions.get(sessionId)
    const day = days.get(dayId)
    assertValid(session && day && !seen.has(sessionId))
    seen.add(sessionId)

    const slots = day.slots.slice(firstSlot, firstSlot + session.slotCount)
    assertValid(slots.length === session.slotCount)
    assertValid(slots.slice(0, -1).every(({ breakAfter }) => !breakAfter))
    const crosses = slots.slice(0, -1).some(({ recessAfter }) => recessAfter)
    assertValid(!crosses || session.mayCrossRecess)
    const { frequency } = session
    const isRightWeek =
      frequency.kind === 'everyWeek'
        ? new Set(weekIds).size === cycle.size && weekIds.every((id) => cycle.has(id))
        : weekIds.length === 1 && frequency.weekIds.includes(weekIds[0])
    assertValid(isRightWeek)

    const room = roomId === null ? null : rooms.get(roomId)
    assertValid(room !== undefined && Boolean(room) === Boolean(session.roomTypeId))
    assertValid(!room || room.typeIds.includes(session.roomTypeId!))
    const lock = locks.get(sessionId)
    const isKept =
      !lock ||
      (lock.dayId === dayId &&
        lock.firstSlot === firstSlot &&
        lock.weekIds.length === weekIds.length &&
        lock.weekIds.every((id) => weekIds.includes(id)) &&
        (!lock.roomId || lock.roomId === roomId))
    assertValid(isKept)

    const profiles = session.groupIds.flatMap((id) => pupilsOf.get(id) ?? []).map(({ id }) => id)
    const present = new Set([...session.teacherIds, ...profiles, ...(roomId ? [roomId] : [])])
    for (const weekId of weekIds)
      for (const owner of present)
        for (let slot = firstSlot; slot < firstSlot + session.slotCount; slot++) {
          const key = `${owner} ${weekId} ${dayId} ${slot}`
          assertValid(!taken.has(key))
          taken.add(key)
        }

    const isFree = frequency.kind === 'oneWeek' && frequency.weekIds.length > 1
    return {
      lessonId: names.find(sessionId)!.id,
      weekday: Number(names.find(dayId)!.id),
      startMinute: day.slots[firstSlot].startMinute,
      week: isFree ? LETTERS[names.find(weekIds[0])!.id] : null,
      roomId: roomId && names.find(roomId)!.id,
    }
  })
  const unplaced = problem.sessions.filter(({ id }) => !seen.has(id))
  return { placed, unplacedIds: unplaced.map(({ id }) => names.find(id)!.id) }
}
