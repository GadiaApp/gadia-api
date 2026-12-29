import type { LimitKind } from '#models/load_limit'
import type { Limit, SubjectDayLimit } from '#services/week_board/types'

/**
 * The solver has one limit for the whole school. Gadia sends the loosest one, so
 * that a timetable that suits Gadia always suits the solver too.
 */
export interface SoftLimit {
  /**
   * Null when somebody has no limit: then nobody can have one
   */
  value: number | null

  /**
   * Some people have a stricter limit than the one that is sent
   */
  isLoosened: boolean
}

const NONE: SoftLimit = { value: null, isLoosened: false }

/**
 * Keeps the loosest of the limits of each person, null standing for none.
 */
export function loosest(bounds: (number | null)[]): SoftLimit {
  const known = bounds.filter((bound) => bound !== null)
  if (known.length === 0) return NONE
  const value = known.length < bounds.length ? null : Math.max(...known)
  return { value, isLoosened: known.some((bound) => bound !== value) }
}

/**
 * An exception takes the place of the value of the school, even when it lifts it.
 */
export function applying<Rule>(
  rules: Rule[],
  targetOf: (rule: Rule) => string | null,
  ids: string[]
) {
  const own = rules.filter((rule) => ids.includes(targetOf(rule) ?? ''))
  return own.length > 0 ? own : rules.filter((rule) => targetOf(rule) === null)
}

const strictest = (values: (number | null)[]) => {
  const known = values.filter((value) => value !== null)
  return known.length > 0 ? Math.min(...known) : null
}

/**
 * The value that this person, or these pupils, must respect. A preference is
 * not one: the solver would make it a rule.
 */
export function requiredLimit(
  limits: Limit[],
  audience: Limit['audience'],
  kind: LimitKind,
  ids: string[]
) {
  const alike = limits.filter((limit) => limit.audience === audience && limit.kind === kind)
  const mine = applying(alike, ({ targetId }) => targetId, ids)
  return strictest(mine.filter(({ isRequired }) => isRequired).map(({ value }) => value))
}

/**
 * The most lessons of a subject that all these groups accept in a day.
 */
export function requiredDayLessons(
  limits: SubjectDayLimit[],
  subjectId: string,
  groupIds: string[]
) {
  const alike = limits.filter((limit) => limit.subjectId === subjectId)
  return strictest(
    groupIds.flatMap((id) =>
      applying(alike, ({ groupId }) => groupId, [id])
        .filter(({ isRequired }) => isRequired)
        .map(({ dayLessons }) => dayLessons)
    )
  )
}
