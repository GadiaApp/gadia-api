import type { FamilyState, SchoolState } from '#contracts/absences'
import { AbsenceSchema } from '#database/schema'

/**
 * Lessons that a pupil missed one after the other, on one day. It follows the roll calls: only
 * the decision belongs to the school life.
 */
export default class Absence extends AbsenceSchema {
  declare familyState: FamilyState
  declare schoolState: SchoolState
}
