import { TimetablePreferenceSchema } from '#database/schema'
import type { PreferenceLevels } from '#services/solver/preferences'

/**
 * What the school prefers in a timetable, as it was chosen the last time. There
 * is one row at most.
 */
export default class TimetablePreference extends TimetablePreferenceSchema {
  declare levels: PreferenceLevels
}
