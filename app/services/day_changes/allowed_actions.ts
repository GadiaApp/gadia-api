import type { Grant } from '#contracts/rights'
import type Occurrence from '#models/occurrence'
import { canCorrectPast } from '#services/day_changes/reach'
import { hasBegun, isChanged, type SchoolTime } from '#services/occurrences/plan'

/**
 * What can be done to one lesson. "move" also covers an exchange, and "join" brings it the pupils
 * of another one.
 */
export const LESSON_ACTIONS = [
  'rooms',
  'teachers',
  'move',
  'hours',
  'join',
  'note',
  'cancel',
  'restore',
  'remove',
] as const

export type LessonAction = (typeof LESSON_ACTIONS)[number]

interface Situation {
  /**
   * The rights of the person over this lesson
   */
  grants: Grant[]
  isCalled: boolean
  isYearOver: boolean
  now: SchoolTime
}

/**
 * Tells what a screen can offer for a lesson, so that a refusal comes before the
 * click. "LessonChanges" stays the judge: it also knows who and what is taken.
 */
export function allowedActions(
  lesson: Occurrence,
  { grants, isCalled, isYearOver, now }: Situation
): LessonAction[] {
  const isOpen = (moment: { heldOn: string; startMinute: number }) =>
    canCorrectPast(grants) || !hasBegun(moment, now)
  if (isYearOver || !isOpen(lesson)) return []
  if (isCalled) return lesson.isCancelled ? [] : ['rooms', 'note']
  const first = { heldOn: lesson.plannedOn, startMinute: lesson.plannedStartMinute }
  const isAway = lesson.isCancelled || lesson.isMoved
  const canRestore = (lesson.isExtra ? isAway : isChanged(lesson)) && isOpen(first)
  return LESSON_ACTIONS.filter((action) => {
    if (action === 'restore') return canRestore
    if (action === 'remove') return lesson.isExtra
    return !lesson.isCancelled && !(action === 'join' && lesson.isExtra)
  })
}
