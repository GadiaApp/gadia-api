import type { SolverExplanation, SolverProblem, SolverServiceLimits } from '#contracts/solver'
import { SolverBusy, SolverMissing } from '#exceptions/solver_exceptions'
import { NotDraft } from '#exceptions/timetable_exceptions'
import Group from '#models/group'
import Room from '#models/room'
import DraftProblem from '#services/solver/draft_problem'
import SolverClient from '#services/solver/solver_client'
import type SolverNames from '#services/solver/solver_names'
import { type SolverSettings, solverSettings } from '#services/solver/solver_settings'
import { loadDraft } from '#services/week_board/load'

/**
 * Causes that Gadia knows how to say. Any other one becomes "other".
 */
const CAUSES = [
  'aligned_sessions_share_teacher',
  'aligned_sessions_share_students',
  'teacher_overloaded',
  'students_overloaded',
  'rooms_overloaded',
  'equipment_overloaded',
  'no_room_of_type',
  'rooms_too_small',
  'session_too_long',
  'session_has_no_place',
  'lock_on_forbidden_place',
  'conflicting_locks',
  'contradictory_bindings',
  'bound_sessions_have_no_common_place',
  'equipment_missing',
  'course_needs_more_days',
  'rules_contradict',
  'not_found_in_time',
] as const

export type Cause = (typeof CAUSES)[number] | 'other'

const RESOURCES = ['teacher', 'group', 'room', 'roomType'] as const

type ResourceKind = (typeof RESOURCES)[number]

/**
 * Why no timetable respects the rules, with the lines of Gadia
 */
export interface Finding {
  cause: Cause

  /**
   * False when a timetable may exist in spite of it
   */
  isProven: boolean
  lessonIds: string[]
  resources: { kind: ResourceKind; id: string }[]

  /**
   * What is asked for, and what there is
   */
  required: number | null
  available: number | null
}

/**
 * A check holds a whole draft in memory while it waits for the solver: there is
 * one at a time.
 */
let isChecking = false

const SIZES = ['sessions', 'teachers', 'groups', 'profiles', 'rooms'] as const

export type Size = (typeof SIZES)[number]

/**
 * Finds what the solver names in the draft. Pupils who have the same groups are
 * told by these groups.
 */
function describe(names: SolverNames, explanation: SolverExplanation): Finding {
  const { code, proven, sessionIds, resourceIds, values } = explanation
  const resources = [...new Set(resourceIds)].flatMap((name) => {
    const found = names.find(name)
    if (!found) return []
    if (found.kind === 'profile')
      return found.id.split(' ').map((id) => ({ kind: 'group' as const, id }))
    if (found.kind === 'keptRoom') return [{ kind: 'room' as const, id: found.id }]
    const kind = RESOURCES.find((known) => known === found.kind)
    return kind ? [{ kind, id: found.id }] : []
  })
  const known = new Map(resources.map((resource) => [`${resource.kind} ${resource.id}`, resource]))
  return {
    cause: CAUSES.find((cause) => cause === code) ?? 'other',
    isProven: proven,
    lessonIds: [...new Set(sessionIds)].flatMap((name) => {
      const found = names.find(name)
      return found?.kind === 'lesson' ? [found.id] : []
    }),
    resources: [...known.values()],
    required: values?.required ?? null,
    available: values?.available ?? null,
  }
}

/**
 * Which numbers go beyond what the solver accepts.
 */
const findTooMany = (problem: SolverProblem, limits: SolverServiceLimits) =>
  SIZES.filter((size) => problem[size].length > limits[size])

/**
 * Says a draft in the words of the solver, with what is missing for that.
 */
export async function prepareDraft(timetableId: string) {
  const { timetable, ...draft } = await loadDraft(timetableId)
  if (timetable.state !== 'draft') throw new NotDraft()
  const { schoolYearId, startsOn } = timetable
  const groups = await Group.query().where({ schoolYearId })
  const rooms = await Room.query()
  return new DraftProblem({ ...draft, day: startsOn, groups, rooms }).build()
}

/**
 * Asks the solver whether the data contradict themselves. Nothing leaves while
 * something is missing. Finding nothing does not prove that a timetable exists.
 */
export async function checkDraft(timetableId: string) {
  const settings = solverSettings()
  if (!settings) throw new SolverMissing()
  if (isChecking) throw new SolverBusy()
  isChecking = true
  try {
    return await askSolver(timetableId, settings)
  } finally {
    isChecking = false
  }
}

async function askSolver(timetableId: string, settings: SolverSettings) {
  const { problem, names, missing, leftOut } = await prepareDraft(timetableId)
  const nothing = { missing, leftOut, tooMany: [] as Size[], findings: [] as Finding[] }
  if (missing.length > 0) return nothing

  const client = new SolverClient(settings)
  const { limits } = await client.readCapabilities()
  const tooMany = findTooMany(problem, limits)
  if (tooMany.length > 0) return { ...nothing, tooMany }
  const { explanations } = await client.check(problem)
  return { ...nothing, findings: explanations.map((one) => describe(names, one)) }
}
