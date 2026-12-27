import { SubjectGapSchema } from '#database/schema'

/**
 * - half_day, day, two_days: the gap to keep between the two subjects
 * - no_follow: the second one never comes just after the first one
 * - before: the first one always comes before the second one in the week
 */
export const GAP_KINDS = ['half_day', 'day', 'two_days', 'no_follow', 'before'] as const

export type GapKind = (typeof GAP_KINDS)[number]

/**
 * What two subjects of the same pupils have to respect.
 */
export default class SubjectGap extends SubjectGapSchema {
  declare kind: GapKind
}
