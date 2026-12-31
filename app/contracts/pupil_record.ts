export const PUNISHMENTS = ['apology', 'work', 'detention', 'lesson_exclusion'] as const
export type Punishment = (typeof PUNISHMENTS)[number]

export const SANCTIONS = [
  'warning',
  'reprimand',
  'community_service',
  'class_exclusion',
  'school_exclusion',
  'expulsion',
] as const
export type Sanction = (typeof SANCTIONS)[number]

/**
 * What the head of the school decides. A pupil can be kept out of the school until a decision: it
 * is no sanction, and it does not stay in the file.
 */
export const HEAD_DECISIONS = [...SANCTIONS, 'access_ban'] as const
export type HeadDecision = (typeof HEAD_DECISIONS)[number]

export const MEASURE_TYPES = [...PUNISHMENTS, ...HEAD_DECISIONS] as const
export type MeasureType = (typeof MEASURE_TYPES)[number]

/**
 * - prepared: written, but not decided yet. The family sees nothing.
 * - given: decided
 * - done, missed: what became of it
 * - cancelled: the family had already read it
 */
export const MEASURE_STATES = ['prepared', 'given', 'done', 'missed', 'cancelled'] as const
export type MeasureState = (typeof MEASURE_STATES)[number]

export const OUTCOMES = ['given', 'done', 'missed'] as const
export type Outcome = (typeof OUTCOMES)[number]

export const DECIDERS = ['head', 'board'] as const
export type Decider = (typeof DECIDERS)[number]

/**
 * When a family reads something: at the hour of the school, at once, or later when somebody
 * decides it
 */
export const PUBLICATIONS = ['usual', 'now', 'held'] as const
export type Publication = (typeof PUBLICATIONS)[number]

export const INCIDENT_PARTS = ['author', 'victim', 'witness'] as const
export type IncidentPart = (typeof INCIDENT_PARTS)[number]

export const INCIDENT_STATES = ['open', 'handled'] as const
export type IncidentState = (typeof INCIDENT_STATES)[number]

export const ENTRY_KINDS = ['remark', 'praise', 'news'] as const
export type EntryKind = (typeof ENTRY_KINDS)[number]

export const PLAN_TYPES = ['ppre', 'pap', 'pps', 'pai'] as const
export type PlanType = (typeof PLAN_TYPES)[number]

export const isPunishment = (type: MeasureType): type is Punishment =>
  (PUNISHMENTS as readonly string[]).includes(type)

/**
 * The code of education lets these ones wait for another offence
 */
const SUSPENDABLE: MeasureType[] = [
  'community_service',
  'class_exclusion',
  'school_exclusion',
  'expulsion',
]
export const isSuspendable = (type: MeasureType) => SUSPENDABLE.includes(type)

const TEMPORARY_EXCLUSIONS: MeasureType[] = ['class_exclusion', 'school_exclusion']
export const isTemporaryExclusion = (type: MeasureType) => TEMPORARY_EXCLUSIONS.includes(type)

/**
 * - todo: given, and somebody has to tell what became of it
 * - prepared: the management has to decide
 * - held: kept from the family until somebody decides
 * - all: everything that was not erased
 */
export const MEASURE_VIEWS = ['todo', 'prepared', 'held', 'all'] as const
export type MeasureView = (typeof MEASURE_VIEWS)[number]
