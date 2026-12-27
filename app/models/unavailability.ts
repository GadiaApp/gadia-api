import { UnavailabilitySchema } from '#database/schema'
import type { WeekLetter } from '#models/week_kind'

export const RULE_WEEKS = ['all', 'a', 'b'] as const

/**
 * Hours when a teacher, a group or a room has no lesson. Without "isRequired",
 * they are only better left free.
 */
export default class Unavailability extends UnavailabilitySchema {
  static table = 'unavailabilities'

  declare weeks: 'all' | WeekLetter
}
