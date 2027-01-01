/**
 * What makes good classes, in the order that Gadia advises:
 * - options: options where the school wants them, and few electives in each class
 * - apart, together: what the school wants for some pupils
 * - behaviour: pupils with punishments and sanctions spread over the classes
 * - sizes: about as many pupils everywhere
 */
export const CLASS_PRIORITIES = ['options', 'apart', 'together', 'behaviour', 'sizes'] as const

export type ClassPriority = (typeof CLASS_PRIORITIES)[number]

/**
 * Where an option goes: in some classes, or in few of them, whichever they are. An option without
 * a rule can be anywhere.
 */
export interface OptionRule {
  subjectId: string
  classIds: string[]
  maxClasses: number | null
}

export interface ClassSettingContent {
  classes: { classId: string; maxSize: number }[]
  rules: OptionRule[]
  maxElectives: number | null
  priorities: ClassPriority[]
}

export interface PlannedPupil {
  id: string
  classId: string | null

  /**
   * The next calculation leaves this pupil in their class
   */
  isKept: boolean
  subjectIds: string[]
  optionIds: string[]

  /**
   * Missing in the proposals made before the trainings, and null for a level without any
   */
  trainingId?: string | null
}

export interface ClassPlanContent {
  pupils: PlannedPupil[]

  /**
   * How many pupils with a punishment or a sanction each class had at the last calculation. Who
   * they are is never kept. Null when nothing was calculated.
   */
  marked: { classId: string; count: number }[] | null

  /**
   * Whether somebody has moved a pupil since that calculation
   */
  isMoved: boolean
}
