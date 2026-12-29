import { randomUUID } from 'node:crypto'
import db from '@adonisjs/lucid/services/db'
import type {
  RepairScope,
  SolverCapabilities,
  SolverPlacement,
  SolverProblem,
  SolverRepairRequest,
} from '#contracts/solver'
import { InvalidGrid } from '#exceptions/solver_exceptions'
import { NotDraft } from '#exceptions/timetable_exceptions'
import Lesson from '#models/lesson'
import Occurrence from '#models/occurrence'
import { schoolTime } from '#services/calendar'
import { findClashes } from '#services/occurrences/clashes'
import { hasBegun } from '#services/occurrences/plan'
import type { Rights } from '#services/rights_service'
import { describeLesson, withDetails } from '#services/schedules'
import { countLevels, tryPlaces } from '#services/solver/calculation_result'
import { findTooMany, readProblem } from '#services/solver/draft_check'
import { type FoundPlace, readGrid } from '#services/solver/found_grid'
import DraftProblem from '#services/solver/draft_problem'
import { isOldSolver, withoutUnknown } from '#services/solver/known_by_solver'
import { oneAtATime } from '#services/solver/one_at_a_time'
import { readPreferences, weigh } from '#services/solver/preferences'
import type SolverClient from '#services/solver/solver_client'
import type SolverNames from '#services/solver/solver_names'
import { readWeek } from '#services/solver/week_problem'

const MOST_MILLISECONDS = 3000
const MOST_MOVED = 50
const MOST_SEEDS = 2 ** 31

interface Question {
  problem: SolverProblem
  names: SolverNames
  currentTimetable: SolverPlacement[]
  pastSlots: SolverRepairRequest['pastSlots']
  scope: RepairScope
  stepsPerHour: number
}

/**
 * Asks for a repair, and keeps the proposals that make sense. Finding none does
 * not prove that there is none.
 */
async function search(
  client: SolverClient,
  capabilities: SolverCapabilities,
  { names, scope, stepsPerHour, ...question }: Question
) {
  const { limits, preferences } = capabilities
  const { problem } = withoutUnknown({ problem: question.problem, leftOut: [] }, capabilities)
  if (findTooMany(problem, limits).length > 0) return []
  const { proposals } = await client.repair({
    ...question,
    problem,
    id: randomUUID(),
    preferences: { weights: weigh(await readPreferences(), preferences, stepsPerHour) },
    settings: {
      scope,
      maxMovedSessions: MOST_MOVED,
      maxMilliseconds: Math.min(MOST_MILLISECONDS, limits.repairMilliseconds),
      seed: Math.floor(Math.random() * MOST_SEEDS),
    },
  })
  return proposals.flatMap(({ placements }) => {
    try {
      const { placed } = readGrid(question.problem, placements, names)
      return placed.length > 0 ? [placed] : []
    } catch (error) {
      if (error instanceof InvalidGrid) return []
      throw error
    }
  })
}

interface DayRepair {
  day: string
  lessonIds: string[]
  scope: RepairScope
}

type Week = Awaited<ReturnType<typeof readWeek>>

/**
 * Checks the moves together with the rules of a real day: a proposal is never
 * shown if it would then be refused.
 */
function readMoves(week: Week, lessonIds: string[], placed: FoundPlace[]) {
  const { snapshot, lessons, dayOf } = week
  const now = schoolTime()
  const ids = placed.map(({ lessonId }) => lessonId)
  const moved = placed.map(({ lessonId, weekday, startMinute, roomId }) => {
    const lesson = lessons.get(lessonId)!
    const { startMinute: from, endMinute: to, roomIds } = lesson
    const heldOn = dayOf(weekday)
    const rooms = roomId ? [roomId, ...roomIds.slice(1).filter((id) => id !== roomId)] : roomIds
    return { ...lesson, heldOn, startMinute, endMinute: startMinute + to - from, roomIds: rooms }
  })
  const isSound =
    lessonIds.every((id) => ids.includes(id)) &&
    moved.every((one) => !hasBegun(one, now) && snapshot.check(one, ids).length === 0) &&
    moved.every((one, index) =>
      moved
        .slice(index + 1)
        .every((other) => findClashes(one, other, snapshot.sharesPupils).length === 0)
    )
  return isSound ? moved : null
}

/**
 * Looks for another time, in the same week, for lessons that cannot take place.
 * Nothing is written: somebody accepts the moves, or does not.
 */
export const repairDay = oneAtATime(
  async (client, { day, lessonIds, scope }: DayRepair, rights: Rights) => {
    const read = (isOld: boolean) => readWeek(day, lessonIds, rights, db.connection(), isOld)
    const known = await read(false)
    const capabilities = await client.readCapabilities()
    const week = isOldSolver(capabilities) ? await read(true) : known
    const { problem, names, currentTimetable, pastSlots, stepsPerHour } = week
    const question = { problem, names, currentTimetable, pastSlots, scope, stepsPerHour }
    const found = await search(client, capabilities, question)
    const proposals = found.flatMap((placed) => {
      const moves = readMoves(week, lessonIds, placed)
      return moves ? [moves] : []
    })
    const ids = [...new Set(proposals.flat().map(({ id }) => id))]
    const rows = await withDetails(Occurrence.query().whereIn('id', ids))
    const details = new Map(rows.map((row) => [row.id, row]))
    return {
      proposals: proposals.map((moves) => ({
        pupilCount: week.pupilsOf(moves.flatMap(({ groupIds }) => groupIds)),
        moves: moves.map(({ id, version, heldOn, startMinute, endMinute, roomIds }) => ({
          lesson: describeLesson(details.get(id)!),
          version,
          day: heldOn,
          startMinute,
          endMinute,
          roomIds,
        })),
      })),
    }
  }
)

/**
 * Looks for a place for the lessons of a draft that have none, or that a new
 * rule does not allow any more. The answer is a list of moves for the draft.
 */
export const repairDraft = oneAtATime(async (client, timetableId: string, scope: RepairScope) => {
  const { timetable, source, draft } = await readProblem(timetableId)
  if (timetable.state !== 'draft') throw new NotDraft()
  const built = draft.build()
  const { missing } = built
  if (missing.length > 0) return { missing, proposals: [] }
  const capabilities = await client.readCapabilities()
  const known = isOldSolver(capabilities) ? new DraftProblem(source, true).build() : built
  const found = await search(client, capabilities, {
    problem: known.problem,
    names: known.names,
    currentTimetable: known.previousTimetable,
    pastSlots: [],
    scope,
    stepsPerHour: known.stepsPerHour,
  })
  const ids = found.flat().map(({ lessonId }) => lessonId)
  const rows = await Lesson.query().whereIn('id', ids)
  const versions = new Map(rows.map(({ id, version }) => [id, version]))
  return {
    missing,
    proposals: found.map((placed) => {
      const { issues } = tryPlaces(timetable, source, { placed, unplacedIds: [] })
      return {
        issues: countLevels(issues),
        moves: placed.map(({ lessonId, weekday, startMinute, week, roomId }) => ({
          id: lessonId,
          version: versions.get(lessonId)!,
          place: { weekday, startMinute, ...(week && { week }) },
          roomIds: roomId ? [roomId] : [],
        })),
      }
    }),
  }
})
