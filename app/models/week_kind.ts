import { WeekKindSchema } from '#database/schema'

export const WEEK_LETTERS = ['a', 'b'] as const

export type WeekLetter = (typeof WEEK_LETTERS)[number]

/**
 * Tells whether a week is a week A or B. A school that does not use them has no
 * row.
 */
export default class WeekKind extends WeekKindSchema {
  declare kind: WeekLetter
}
