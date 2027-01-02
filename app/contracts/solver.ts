/**
 * Messages exchanged with the solver, the separate service that calculates
 * timetables. An identifier means nothing outside of the request that has it.
 */

/**
 * Versions of the exchange that Gadia speaks
 */
export const SOLVER_PROTOCOL = '1.0'

/**
 * Slots of a day, by their rank from 0, in some weeks or in every one
 */
export interface SolverDaySlots {
  dayId: string
  slots: number[]
  weekIds?: string[]
}

/**
 * Limits of a single person, in minutes that count
 */
export interface SolverPersonLimits {
  minutesPerDay?: number
  minutesPerHalfDay?: number
  spanMinutes?: number
  workedHalfDays?: number
}

export type SolverRelationKind =
  | 'different_half_days'
  | 'different_days'
  | 'two_days_apart'
  | 'same_day'
  | 'ordered'
  | 'not_consecutive'
  | 'same_start'
  | 'consecutive'

/**
 * What two sessions owe each other, in the weeks when both take place
 */
export interface SolverRelation {
  id: string
  kind: SolverRelationKind
  sessionIds: [string, string]
}

/**
 * The most sessions or minutes of a list in one day
 */
export interface SolverDayLimit {
  id: string
  sessionIds: string[]
  sessions?: number
  minutes?: number
}

export type SolverFrequency = { kind: 'everyWeek' } | { kind: 'oneWeek'; weekIds: string[] }

export interface SolverPlacement {
  sessionId: string
  dayId: string
  firstSlot: number
  weekIds: string[]
  roomId?: string | null
}

export interface SolverSession {
  id: string
  courseId: string
  teacherIds: string[]
  groupIds: string[]
  slotCount: number
  frequency: SolverFrequency
  equipment: { equipmentId: string; quantity: number }[]
  roomTypeId?: string | null
  mayCrossRecess?: boolean
  startsAnywhere?: boolean
  countedMinutes?: number
}

export interface SolverSessionSet {
  id: string
  sessionIds: string[]
}

/**
 * Limits of the whole school. A missing one is not enforced.
 */
export interface SolverLimits {
  teacherSlotsPerDay?: number
  teacherSpanMinutes?: number
  profileSlotsPerDay?: number
  profileSpanMinutes?: number
  courseSessionsPerDay?: number
  lunch?: { fromMinute: number; toMinute: number; freeMinutes: number }
}

export interface SolverProblem {
  cycle: { id: string }[]
  days: {
    id: string
    position?: number
    slots: {
      startMinute: number
      endMinute: number
      breakAfter?: boolean
      recessAfter?: boolean
      noStart?: boolean
      opensHalfDay?: boolean
    }[]
  }[]
  sites: { id: string }[]
  travelTimes: { siteIds: [string, string]; minutes: number }[]
  roomTypes: { id: string }[]
  rooms: {
    id: string
    siteId: string
    capacity: number
    typeIds: string[]
    unavailable: SolverDaySlots[]
  }[]
  equipment: { id: string; quantity: number }[]
  teachers: {
    id: string
    unavailable: SolverDaySlots[]
    avoid: SolverDaySlots[]
    limits?: SolverPersonLimits
  }[]
  groups: { id: string; unavailable: SolverDaySlots[] }[]
  profiles: { id: string; size: number; groupIds: string[]; limits?: SolverPersonLimits }[]
  courses: { id: string; subjectId: string }[]
  sessions: SolverSession[]
  alignments: SolverSessionSet[]
  sequences: SolverSessionSet[]
  locks: SolverPlacement[]
  limits: SolverLimits
  relations?: SolverRelation[]
  dayLimits?: SolverDayLimit[]
  wishes?: SolverWish[]
}

/**
 * What a timetable can break, at a cost for each time
 */
export type SolverWishRule =
  | { kind: 'hours' | 'uncut'; sessionIds: string[]; slots: SolverDaySlots[] }
  | { kind: 'room_hours'; roomId: string; slots: SolverDaySlots[] }
  | { kind: 'seats'; roomId: string; capacity: number }
  | { kind: 'limits'; personId: string; limits: SolverPersonLimits }
  | { kind: 'lunch'; lunch: NonNullable<SolverLimits['lunch']> }
  | { kind: 'relation'; relation: SolverRelationKind; sessionIds: [string, string] }
  | { kind: 'day_limit'; sessionIds: string[]; sessions?: number; minutes?: number }

export interface SolverWish {
  id: string

  /**
   * True for a rule that the school has set aside: it should be broken as little as
   * possible
   */
  isStrong: boolean
  rule: SolverWishRule
}

export interface SolverCheckRequest {
  protocolVersion: string
  problem: SolverProblem

  /**
   * Asks also whether this timetable can be improved
   */
  timetable?: SolverPlacement[]
}

/**
 * People whose week must not get worse, each one taken alone
 */
export type SolverProtection = 'students' | 'teachers'

/**
 * Why no complete timetable exists. A code that Gadia does not know stays
 * readable: it is said with a general sentence.
 */
export interface SolverExplanation {
  code: string
  proven: boolean
  sessionIds: string[]
  resourceIds: string[]
  rules: string[]
  values?: { required: number; available: number } | null
}

export interface SolverCheckResult {
  explanations: SolverExplanation[]
}

/**
 * The largest values that the solver accepts
 */
export interface SolverServiceLimits {
  calculationSeconds: number
  repairMilliseconds: number
  requestBytes: number
  decompressedBytes: number
  sessions: number
  teachers: number
  groups: number
  profiles: number
  rooms: number
}

export interface SolverCapabilities {
  engineVersion: string
  protocolVersions: string[]
  limits: SolverServiceLimits

  /**
   * Every timetable respects them
   */
  rules?: string[]

  /**
   * What makes a timetable pleasant, with the weight that the solver advises
   */
  preferences: { code: string; weight: number }[]

  /**
   * Who can be protected while a timetable is improved
   */
  protections?: string[]

  /**
   * What it can make for a year to come
   */
  preparations?: string[]
}

export interface SolverCalculationRequest {
  protocolVersion: string
  id: string
  kind: 'timetable'
  problem: SolverProblem
  preferences: { weights: Record<string, number> }
  settings: { maxSeconds: number; seed: number }
  previousTimetable: SolverPlacement[]

  /**
   * With somebody in it, the former timetable is improved instead of looking for a new one
   */
  protected?: SolverProtection[]
}

/**
 * Asks for the groups of the subjects that pupils chose. Groups of one block take place at the
 * same time. Only numbers of pupils leave, nobody in particular.
 */
export interface SolverElectivesRequest {
  blocks: number
  subjects: { id: string; minSize: number; maxSize: number; maxTogether: number }[]
  choices: { id: string; size: number; subjectIds: string[] }[]
  settings: { maxMilliseconds: number; seed: number }
}

export interface SolverElectives {
  groups: { subjectId: string; block: number }[]

  /**
   * How many pupils of a choice attend the same groups, given by their ranks
   */
  shares: { choiceId: string; size: number; groups: number[] }[]
}

/**
 * Asks for the classes of a level. A pupil is a number drawn for this question: neither names, nor
 * reasons, nor facts leave.
 */
export interface SolverClassesRequest {
  classes: { id: string; capacity: number; optionIds: string[] }[]
  students: {
    id: string
    optionIds: string[]
    electiveIds: string[]

    /**
     * The pupils of each band are spread over the classes
     */
    band: number | null
    lockedClassId: string | null
  }[]
  pairs: { studentIds: string[]; kind: 'keepApart' | 'preferApart' | 'preferTogether' }[]

  /**
   * Options that should be in few classes
   */
  gatherings: { optionId: string; maxClasses: number }[]
  maxElectives: number | null

  /**
   * Sets of pupils to gather or to spread. Missing when there are none: a solver that does not
   * know them yet still answers.
   */
  traits?: { id: string; kind: 'gather' | 'spread'; sets: string[][] }[]
  priorities: (string | { traitId: string })[]
  settings: { maxMilliseconds: number; seed: number }
}

export interface SolverClasses {
  placements: { studentId: string; classId: string }[]
}

export const SOLVER_STAGES = [
  'checking',
  'placing',
  'explaining',
  'improving',
  'verifying',
] as const

export type SolverStage = (typeof SOLVER_STAGES)[number]

export interface SolverProgress {
  status: 'queued' | 'running' | 'finished' | 'failed'

  /**
   * Null for a stage that Gadia does not know
   */
  stage: SolverStage | null
  unplacedCount: number | null
}

export const SOLVER_OUTCOMES = ['complete', 'impossible', 'undecided'] as const

export type SolverOutcome = (typeof SOLVER_OUTCOMES)[number]

export interface SolverResult {
  outcome: SolverOutcome
  placements: SolverPlacement[]
  explanations: SolverExplanation[]
}

/**
 * Which lessons may move: those without a place, also those of the same pupils,
 * or all of them
 */
export const REPAIR_SCOPES = ['displacedSessions', 'sameStudents', 'wholeSchool'] as const

export type RepairScope = (typeof REPAIR_SCOPES)[number]

export interface SolverRepairRequest {
  id: string
  problem: SolverProblem
  preferences: { weights: Record<string, number> }
  currentTimetable: SolverPlacement[]
  pastSlots: SolverDaySlots[]
  settings: { scope: RepairScope; maxMovedSessions: number; maxMilliseconds: number; seed: number }
}

export interface SolverRepairResult {
  /**
   * The least disruptive first. None proves nothing.
   */
  proposals: { placements: SolverPlacement[] }[]
}
