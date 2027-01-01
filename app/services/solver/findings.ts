import type { SolverExplanation } from '#contracts/solver'
import { familiesOf, type RuleFamily } from '#services/solver/relaxing'
import type SolverNames from '#services/solver/solver_names'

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
  'unusable_timetable',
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

  /**
   * Families of rules to set aside for this cause to disappear, when there are
   */
  families: RuleFamily[]
  lessonIds: string[]
  resources: { kind: ResourceKind; id: string }[]

  /**
   * What is asked for, and what there is
   */
  required: number | null
  available: number | null
}

/**
 * Finds what the solver names in the draft. Pupils who have the same groups are
 * told by these groups.
 */
export function describeFinding(names: SolverNames, explanation: SolverExplanation): Finding {
  const { code, proven, sessionIds, resourceIds, rules, values } = explanation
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
    families: familiesOf(rules),
    lessonIds: [...new Set(sessionIds)].flatMap((name) => {
      const found = names.find(name)
      return found?.kind === 'lesson' ? [found.id] : []
    }),
    resources: [...known.values()],
    required: values?.required ?? null,
    available: values?.available ?? null,
  }
}
