import { DaySlotSchema } from '#database/schema'

/**
 * Which lessons can start with a slot: all of them, only those that do not last whole hours of
 * lesson, or none.
 */
export type SlotStarts = 'all' | 'uneven' | 'none'

/**
 * Part of a school day where a lesson can take place. Monday is the weekday 1,
 * and the hours are minutes since midnight.
 */
export default class DaySlot extends DaySlotSchema {
  /**
   * What the slot is worth in the hours of a course: often 60 for 55 minutes
   */
  declare countedMinutes: number

  /**
   * No lesson goes across this break
   */
  declare hasBreakAfter: boolean

  declare starts: SlotStarts
}
