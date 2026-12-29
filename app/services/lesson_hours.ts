import { InvalidSlots } from '#exceptions/timetable_exceptions'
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
   * A lesson can also start at a step inside
   */
  canStartInside: boolean
}

/**
 * Shares a number in whole parts, the largest ones first.
 */
const share = (total: number, count: number) =>
  Array.from({ length: count }, (_, index) => Math.ceil((total - index) / count))

/**
 * Where each step ends. Each lasts what it counts for, and the last one takes what is left: half of
 * 55 minutes that count for 60 are 30 minutes, then 25. An hour too short for this is cut evenly.
 */
function cutLength({ startMinute, endMinute, countedMinutes }: LessonHour, steps: StepsPerHour) {
  const length = endMinute - startMinute
  const usual = Math.floor(countedMinutes / steps)
  const isLongEnough = usual > 0 && usual * (steps - 1) < length
  const lengths = isLongEnough
    ? [...Array<number>(steps - 1).fill(usual), length - usual * (steps - 1)]
    : share(length, steps)
  return lengths.map(
    (_, index) => startMinute + lengths.slice(0, index + 1).reduce((sum, one) => sum + one, 0)
  )
}

/**
 * Cuts the hours of a school in steps. What follows an hour follows its last step.
 */
export function cutHours(hours: LessonHour[], steps: StepsPerHour): Required<Slot>[] {
  return hours.flatMap((hour) => {
    const { weekday, startMinute, endMinute, countedMinutes, canStartInside } = hour
    if (endMinute - startMinute < steps || countedMinutes < steps) throw new InvalidSlots()
    const ends = cutLength(hour, steps)
    const counted = share(countedMinutes, steps)
    return ends.map((end, index) => {
      const isLast = index === steps - 1
      return {
        weekday,
        startMinute: index === 0 ? startMinute : ends[index - 1],
        endMinute: end,
        countedMinutes: counted[index],
        hasBreakAfter: isLast && hour.hasBreakAfter,
        hasRecessAfter: isLast && hour.hasRecessAfter,
        continuesHour: index > 0,
        isStartForbidden: index > 0 && !canStartInside,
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
    last.canStartInside ||= !step.isStartForbidden
  }
  return hours
}
