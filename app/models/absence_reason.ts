import { AbsenceReasonSchema } from '#database/schema'

/**
 * Why a pupil was away, in the words of the school. One that was used is withdrawn, never
 * deleted: the former absences keep it.
 */
export default class AbsenceReason extends AbsenceReasonSchema {}
