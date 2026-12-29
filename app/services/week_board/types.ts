import type { Audience, LimitKind } from '#models/load_limit'
import type { LinkKind } from '#models/lesson_link'
import type { GapKind } from '#models/subject_gap'
import type { Place, Slot } from '#services/day_grid'

/**
 * Weeks as two bits: 1 for A, 2 for B, 3 for both
 */
export type WeekBits = 1 | 2 | 3

export interface Placement extends Place {
  weeks: WeekBits
}

export interface BoardLesson {
  id: string
  subjectId: string
  slotCount: number
  countedMinutes: number
  roomTypeId: string | null
  canCrossRecess: boolean

  /**
   * Without a type, any room suits it
   */
  needsRoom: boolean
  roomIds: string[]

  /**
   * Teachers chosen for this lesson alone who no longer have its course
   */
  goneTeacherIds: string[]
  isLocked: boolean
  placement: Placement | null
  canChooseWeek: boolean

  /**
   * Weeks of the lesson, before one is chosen
   */
  weeks: WeekBits
}

/**
 * Who cannot be in two lessons at once: a teacher, a room, or the pupils who
 * have exactly the same groups at a moment of the timetable.
 */
export interface Actor {
  kind: 'teacher' | 'pupils' | 'room'

  /**
   * The teacher or the room, or the groups of the pupils
   */
  ids: string[]
  lessonIds: string[]
}

/**
 * A rule that has to be respected, or a wish
 */
export interface Wished {
  isRequired: boolean

  /**
   * Required in the school, and set aside for one calculation
   */
  isRelaxed?: boolean
}

export interface TargetedHours extends Wished {
  targetId: string
  weekday: number
  startMinute: number
  endMinute: number
  weeks: WeekBits
}

export interface Limit extends Wished {
  audience: Audience
  targetId: string | null
  kind: LimitKind
  value: number | null
}

export interface SubjectDayLimit extends Wished {
  subjectId: string
  groupId: string | null
  dayLessons: number | null
  dayMinutes: number | null
}

export interface Gap extends Wished {
  subjectId: string
  otherSubjectId: string
  kind: GapKind
}

export interface Lunch extends Wished {
  startMinute: number
  endMinute: number
  freeMinutes: number
}

export interface Link extends Wished {
  id: string
  kind: LinkKind
  lessonIds: string[]
}

export interface Rules {
  unavailabilities: TargetedHours[]
  limits: Limit[]
  subjectLimits: SubjectDayLimit[]
  gaps: Gap[]
  lunch: Lunch | null

  /**
   * No lesson crosses a recess, but those that have the right to
   */
  protectsRecess: boolean

  /**
   * They are protected in the school, and set aside for one calculation
   */
  hasRelaxedRecess?: boolean
  travels: { siteId: string; otherSiteId: string; minutes: number }[]
}

export interface BoardRoom {
  id: string
  siteId: string
  typeIds: string[]
}

export interface BoardData {
  slots: Slot[]
  lessons: BoardLesson[]
  actors: Actor[]
  rooms: BoardRoom[]
  rules: Rules
  links: Link[]
}

export type IssueCode =
  | 'teacher_busy'
  | 'pupils_busy'
  | 'room_busy'
  | 'no_room_left'
  | 'teacher_gone'
  | 'unavailable'
  | LimitKind
  | 'subject_day'
  | `gap_${GapKind}`
  | 'lunch'
  | 'recess'
  | 'start'
  | 'travel'
  | `link_${LinkKind}`

/**
 * - conflict: somebody or a room would be in two places
 * - required: a rule of the school is not respected
 * - wished: a preference is not respected
 */
export type IssueLevel = 'conflict' | 'required' | 'wished'

export interface Issue {
  code: IssueCode
  level: IssueLevel

  /**
   * The teacher, the room or the group that the issue is about
   */
  targetId: string | null
  lessonIds: string[]
}
