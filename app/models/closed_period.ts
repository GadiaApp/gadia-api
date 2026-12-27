import type { DateTime } from 'luxon'
import { ClosedPeriodSchema } from '#database/schema'

export const CLOSURE_KINDS = ['holidays', 'public_holiday', 'bridge'] as const

export type ClosureKind = (typeof CLOSURE_KINDS)[number]

/**
 * Holidays, or a single day without lessons. Two of them can cross: a public
 * holiday often falls during the holidays.
 */
export default class ClosedPeriod extends ClosedPeriodSchema {
  declare kind: ClosureKind

  /**
   * When the families see it, as the lessons that it removes. Null for at once.
   */
  declare shownAt: DateTime | null
}
