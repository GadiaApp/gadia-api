/**
 * The intentions come during the year, and the final requests at its end. The latter count as soon
 * as a pupil has one.
 */
export const ORIENTATION_STAGES = ['intention', 'final'] as const

export type OrientationStage = (typeof ORIENTATION_STAGES)[number]
