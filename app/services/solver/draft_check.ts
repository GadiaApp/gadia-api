import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type { SolverProblem, SolverServiceLimits } from '#contracts/solver'
import { NotDraft } from '#exceptions/timetable_exceptions'
import Group from '#models/group'
import Room from '#models/room'
import DraftProblem, { type ProblemSource } from '#services/solver/draft_problem'
import { describeFinding, type Finding } from '#services/solver/findings'
import { withoutUnknown } from '#services/solver/known_by_solver'
import { oneAtATime } from '#services/solver/one_at_a_time'
import { loadDraft } from '#services/week_board/load'

const SIZES = ['sessions', 'teachers', 'groups', 'profiles', 'rooms'] as const

export type Size = (typeof SIZES)[number]

/**
 * Which numbers go beyond what the solver accepts.
 */
export const findTooMany = (problem: SolverProblem, limits: SolverServiceLimits) =>
  SIZES.filter((size) => problem[size].length > limits[size])

/**
 * Says a draft in the words of the solver, with what is missing for that.
 */
export async function readProblem(timetableId: string, client?: QueryClientContract) {
  const { timetable, ...draft } = await loadDraft(timetableId, client)
  const { schoolYearId, startsOn } = timetable
  const groups = await Group.query({ client }).where({ schoolYearId })
  const rooms = await Room.query({ client })
  const source = { ...draft, day: startsOn, groups, rooms }
  return { timetable, source, draft: new DraftProblem(source) }
}

/**
 * - locked: the calculation can move every lesson that nobody has locked
 * - placed: it only places the lessons that have no place
 */
export const KEEPS = ['locked', 'placed'] as const

export type Keeps = (typeof KEEPS)[number]

const lockPlaced = ({ data, ...source }: ProblemSource): ProblemSource => ({
  ...source,
  data: {
    ...data,
    lessons: data.lessons.map((lesson) => ({
      ...lesson,
      isLocked: lesson.isLocked || lesson.placement !== null,
    })),
  },
})

/**
 * The marks of the lessons are those of the draft as it is: nothing is locked
 * there by a calculation.
 */
export async function prepareDraft(
  timetableId: string,
  keeps: Keeps = 'locked',
  client?: QueryClientContract
) {
  const { timetable, source, draft } = await readProblem(timetableId, client)
  if (timetable.state !== 'draft') throw new NotDraft()
  const built = draft.build()
  if (keeps === 'locked') return built
  const { fingerprints } = built
  return { ...new DraftProblem(lockPlaced(source)).build(), fingerprints }
}

/**
 * Asks the solver whether the data contradict themselves. Nothing leaves while
 * something is missing. Finding nothing does not prove that a timetable exists.
 */
export const checkDraft = oneAtATime(async (client, timetableId: string, keeps: Keeps) => {
  const built = await prepareDraft(timetableId, keeps)
  const { names, missing } = built
  const nothing = {
    missing,
    leftOut: built.leftOut,
    tooMany: [] as Size[],
    findings: [] as Finding[],
  }
  if (missing.length > 0) return nothing

  const capabilities = await client.readCapabilities()
  const { problem, leftOut } = withoutUnknown(built, capabilities)
  const tooMany = findTooMany(problem, capabilities.limits)
  if (tooMany.length > 0) return { ...nothing, leftOut, tooMany }
  const { explanations } = await client.check(problem)
  return { ...nothing, leftOut, findings: explanations.map((one) => describeFinding(names, one)) }
})
