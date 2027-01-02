import type { PlanType } from '#contracts/pupil_record'

/**
 * What makes good classes, in the order that Gadia advises:
 * - options: options where the school wants them, and few electives in each class
 * - apart, together: what the school wants for some pupils
 * - behaviour: pupils with punishments and sanctions spread over the classes
 * - sizes: about as many pupils everywhere
 */
export const CLASS_PRIORITIES = ['options', 'apart', 'together', 'behaviour', 'sizes'] as const

/**
 * What pupils have in common, which only matters once the school wants it:
 * - repeaters: pupils who stay in the same level
 * - ages: pupils born in the same year
 * - formerClasses: pupils of the same class in the former year
 * - supportPlans: pupils with a support plan of the same type
 */
export const CLASS_TRAITS = ['repeaters', 'ages', 'formerClasses', 'supportPlans'] as const

/**
 * What always matters. The others do when they are in the priorities.
 */
export const LASTING_PRIORITIES = ['options', 'sizes'] as const

export type ClassTrait = (typeof CLASS_TRAITS)[number]

export type ClassPriority = (typeof CLASS_PRIORITIES)[number] | ClassTrait

/**
 * Where an option goes: in some classes, in few of them, whichever they are, or equally in all of
 * them. An option without a rule can be anywhere.
 */
export interface OptionRule {
  subjectId: string
  classIds: string[]
  maxClasses: number | null
  isSpread: boolean
}

export interface ClassSettingContent {
  classes: { classId: string; maxSize: number }[]
  rules: OptionRule[]
  maxElectives: number | null

  /**
   * The most important first. What is missing does not matter.
   */
  priorities: ClassPriority[]

  /**
   * Traits whose pupils stay together. The others are spread over the classes.
   */
  gathered: ClassTrait[]

  /**
   * Support plans that count, when they matter
   */
  planTypes: PlanType[]
}

/**
 * How many pupils of each class a trait is about, never who they are:
 * - repeaters, supportPlans: the pupils that it names
 * - ages: those who were not born in the same year as most of the level
 * - formerClasses: not pupils, but the number of classes that they come from
 */
export interface TraitCount {
  code: ClassTrait
  classId: string
  count: number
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
   * The same for the traits that mattered. Missing in the proposals made before them.
   */
  traits?: TraitCount[]

  /**
   * Whether somebody has moved a pupil since that calculation
   */
  isMoved: boolean
}
