import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type { SolverProblem, SolverServiceLimits } from '#contracts/solver'
import { NotDraft } from '#exceptions/timetable_exceptions'
import Group from '#models/group'
import Room from '#models/room'
import DraftProblem from '#services/solver/draft_problem'
import { describeFinding, type Finding } from '#services/solver/findings'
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

export async function prepareDraft(timetableId: string, client?: QueryClientContract) {
  const { timetable, draft } = await readProblem(timetableId, client)
  if (timetable.state !== 'draft') throw new NotDraft()
  return draft.build()
}

/**
 * Asks the solver whether the data contradict themselves. Nothing leaves while
 * something is missing. Finding nothing does not prove that a timetable exists.
 */
export const checkDraft = oneAtATime(async (client, timetableId: string) => {
  const { problem, names, missing, leftOut } = await prepareDraft(timetableId)
  const nothing = { missing, leftOut, tooMany: [] as Size[], findings: [] as Finding[] }
  if (missing.length > 0) return nothing

  const { limits } = await client.readCapabilities()
  const tooMany = findTooMany(problem, limits)
  if (tooMany.length > 0) return { ...nothing, tooMany }
  const { explanations } = await client.check(problem)
  return { ...nothing, findings: explanations.map((one) => describeFinding(names, one)) }
})
