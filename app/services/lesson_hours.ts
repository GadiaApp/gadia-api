import { InvalidSlots } from '#exceptions/timetable_exceptions'
import type { SlotStarts } from '#models/day_slot'
import type { InsideStarts } from '#models/school_year'
import type { Slot } from '#services/day_grid'

export const STEPS_PER_HOUR = [1, 2, 4] as const

export type StepsPerHour = (typeof STEPS_PER_HOUR)[number]

/**
 * An hour of lesson, as a school says it: 55 minutes that count for 60, for instance. Its steps
 * only matter to those who build a timetable.
 */
export interface LessonHour {
  weekday: number
  startMinute: number
  endMinute: number
  countedMinutes: number
  hasBreakAfter: boolean
  hasRecessAfter: boolean

  /**
   * Any lesson can also start at a step inside, whatever the rule of the school
   */
  canStartInside: boolean
}

/**
 * Shares a number in whole parts, the largest ones first.
 */
const share = (total: number, count: number) =>
  Array.from({ length: count }, (_, index) => Math.ceil((total - index) / count))

interface Step {
  startMinute: number
  endMinute: number
  countedMinutes: number
}

/**
 * Cuts a step in two. The first half lasts what it counts for, and the other one takes what is
 * left: half of 55 minutes that count for 60 are 30 minutes, then 25. A step too short for this is
 * cut evenly.
 */
function halve({ startMinute, endMinute, countedMinutes }: Step): Step[] {
  const length = endMinute - startMinute
  const [first, second] = share(countedMinutes, 2)
  const middle = startMinute + (first < length ? first : Math.ceil(length / 2))
  return [
    { startMinute, endMinute: middle, countedMinutes: first },
    { startMinute: middle, endMinute, countedMinutes: second },
  ]
}

/**
 * Quarters are cut inside the halves: a lesson that ends with a half still ends with a step.
 */
const cutStep = (step: Step, steps: number): Step[] =>
  steps === 1 ? [step] : halve(step).flatMap((half) => cutStep(half, steps / 2))

/**
 * Which lessons start inside an hour, for each rule of a school
 */
const STARTS: Record<InsideStarts, SlotStarts> = { never: 'none', uneven: 'uneven', always: 'all' }

/**
 * Cuts the hours of a school in steps. What follows an hour follows its last step.
 */
export function cutHours(
  hours: LessonHour[],
  steps: StepsPerHour,
  insideStarts: InsideStarts
): Required<Slot>[] {
  return hours.flatMap((hour) => {
    const { weekday, startMinute, endMinute, countedMinutes, canStartInside } = hour
    if (endMinute - startMinute < steps || countedMinutes < steps) throw new InvalidSlots()
    const cut = cutStep({ startMinute, endMinute, countedMinutes }, steps)
    return cut.map((step, index) => {
      const isLast = index === steps - 1
      return {
        weekday,
        ...step,
        hasBreakAfter: isLast && hour.hasBreakAfter,
        hasRecessAfter: isLast && hour.hasRecessAfter,
        continuesHour: index > 0,
        starts: index === 0 || canStartInside ? 'all' : STARTS[insideStarts],
      }
    })
  })
}

/**
 * Puts the steps of a week, in order, back into the hours that everybody reads.
 */
export function joinSteps(steps: Slot[]): LessonHour[] {
  const hours: LessonHour[] = []
  for (const step of steps) {
    const last = hours.at(-1)
    const { hasBreakAfter, hasRecessAfter = false } = step
    if (!step.continuesHour || !last) {
      const { weekday, startMinute, endMinute, countedMinutes } = step
      const own = { weekday, startMinute, endMinute, countedMinutes }
      hours.push({ ...own, hasBreakAfter, hasRecessAfter, canStartInside: false })
      continue
    }
    last.endMinute = step.endMinute
    last.countedMinutes += step.countedMinutes
    last.hasBreakAfter = hasBreakAfter
    last.hasRecessAfter = hasRecessAfter
    last.canStartInside ||= step.starts === 'all'
  }
  return hours
}
