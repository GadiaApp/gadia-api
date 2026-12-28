export const REGIMES = ['external', 'half_board', 'boarder'] as const
export type Regime = (typeof REGIMES)[number]

/**
 * When a pupil can go out between two lessons
 *
 * - never: they stay until their last lesson
 * - usual: when their usual timetable is empty
 * - actual: also when a lesson is cancelled
 */
export const PERMISSIONS = ['never', 'usual', 'actual'] as const
export type LeavePermission = (typeof PERMISSIONS)[number]

/**
 * Null as long as nobody has written it down
 */
export interface LeaveRule {
  regime: Regime | null
  permission: LeavePermission | null
}

/**
 * What is said at the gate. "ask" is for what Gadia cannot know.
 */
export type GateAnswer = 'leave' | 'stay' | 'ask'

export const STUDY_PLACES = ['study', 'library'] as const
export type StudyPlace = (typeof STUDY_PLACES)[number]
