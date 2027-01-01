import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type { SolverProblem, SolverServiceLimits } from '#contracts/solver'
import { NotDraft } from '#exceptions/timetable_exceptions'
import Group from '#models/group'
import Room from '#models/room'
import { dayWithin, today } from '#services/calendar'
import DraftProblem, { type ProblemSource } from '#services/solver/draft_problem'
import { describeFinding, type Finding } from '#services/solver/findings'
import { isOldSolver, withoutUnknown } from '#services/solver/known_by_solver'
import { canProtect, type Protected } from '#services/solver/protection'
import { oneAtATime } from '#services/solver/one_at_a_time'
import { relax, type RuleFamily } from '#services/solver/relaxing'
import { loadDraft } from '#services/week_board/load'

const SIZES = ['sessions', 'teachers', 'groups', 'profiles', 'rooms'] as const

export type Size = (typeof SIZES)[number]

/**
 * Which numbers go beyond what the solver accepts.
 */
export const findTooMany = (problem: SolverProblem, limits: SolverServiceLimits) =>
  SIZES.filter((size) => problem[size].length > limits[size])

/**
 * Says a draft in the words of the solver, with what is missing for that. The pupils and
 * the teachers are those of today once the draft has started: those of its first day may
 * have arrived since, as after an import in the middle of the year.
 */
export async function readProblem(
  timetableId: string,
  client?: QueryClientContract,
  isOld = false
) {
  const { timetable, ...draft } = await loadDraft(timetableId, client)
  const { schoolYearId } = timetable
  const groups = await Group.query({ client }).where({ schoolYearId })
  const rooms = await Room.query({ client })
  const source = { ...draft, day: dayWithin(timetable, today()), groups, rooms }
  return { timetable, source, draft: new DraftProblem(source, isOld) }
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

export interface Choices {
  keeps?: Keeps

  /**
   * Families of rules that this calculation does not have to respect
   */
  relaxed?: RuleFamily[]

  /**
   * People whose week must not get worse. With somebody in it, the draft is improved
   * instead of being calculated again, so it must be complete.
   */
  protects?: Protected[]
}

/**
 * The marks of the lessons are those of the draft as it is: nothing is locked or set
 * aside there by a calculation.
 */
export async function prepareDraft(
  timetableId: string,
  { keeps = 'locked', relaxed = [] }: Choices = {},
  { isOld = false, client }: { isOld?: boolean; client?: QueryClientContract } = {}
) {
  const { timetable, source, draft } = await readProblem(timetableId, client, isOld)
  if (timetable.state !== 'draft') throw new NotDraft()
  const built = draft.build()
  if (keeps === 'locked' && relaxed.length === 0) return built
  const { fingerprints } = built
  const kept = keeps === 'placed' ? lockPlaced(source) : source
  return { ...new DraftProblem(relax(kept, relaxed), isOld).build(), fingerprints }
}

/**
 * Asks the solver whether the data contradict themselves. Nothing leaves while
 * something is missing. Finding nothing does not prove that a timetable exists.
 */
export const checkDraft = oneAtATime(async (client, timetableId: string, choices: Choices) => {
  const first = await prepareDraft(timetableId, choices)
  const { missing } = first
  const nothing = {
    missing,
    leftOut: first.leftOut,
    emptyGroupIds: first.emptyGroupIds,
    tooMany: [] as Size[],
    findings: [] as Finding[],
  }
  if (missing.length > 0) return nothing

  const capabilities = await client.readCapabilities()
  const isOld = isOldSolver(capabilities)
  const built = isOld ? await prepareDraft(timetableId, choices, { isOld }) : first
  const { names } = built
  const { problem, leftOut } = withoutUnknown(built, capabilities)
  const tooMany = findTooMany(problem, capabilities.limits)
  if (tooMany.length > 0) return { ...nothing, leftOut, tooMany }
  const isImproved = (choices.protects ?? []).length > 0 && canProtect(capabilities)
  const { explanations } = await client.check(
    problem,
    isImproved ? built.previousTimetable : undefined
  )
  return { ...nothing, leftOut, findings: explanations.map((one) => describeFinding(names, one)) }
})
