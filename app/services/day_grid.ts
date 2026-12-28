import type { ModelAttributes } from '@adonisjs/lucid/types/model'
import { InvalidSlots } from '#exceptions/timetable_exceptions'
import type DaySlot from '#models/day_slot'

export type Slot = Pick<
  ModelAttributes<DaySlot>,
  'weekday' | 'startMinute' | 'endMinute' | 'countedMinutes' | 'hasBreakAfter'
> & {
  /**
   * A recess, that a school can forbid its lessons to cross
   */
  hasRecessAfter?: boolean
}

export interface Place {
  weekday: number
  startMinute: number
  endMinute: number
}

const byTime = (a: Slot, b: Slot) => a.weekday - b.weekday || a.startMinute - b.startMinute

/**
 * The slots of a week, in order.
 */
export default class DayGrid {
  readonly slots: Slot[]

  constructor(slots: Slot[]) {
    this.slots = slots.toSorted(byTime)
  }

  /**
   * Two slots can touch, but not cross. A pause is a recess or a lunch.
   */
  check() {
    const isWrong = this.slots.some((slot, index) => {
      const { weekday, startMinute, endMinute, hasBreakAfter, hasRecessAfter } = slot
      const next = this.slots[index + 1]
      const crosses = next?.weekday === weekday && next.startMinute < endMinute
      return endMinute <= startMinute || crosses || (hasBreakAfter && hasRecessAfter)
    })
    if (isWrong) throw new InvalidSlots()
  }

  /**
   * The end of a lesson that starts with this slot, or null when it does not fit:
   * its slots follow each other, without a break that stops lessons between them.
   */
  endOf(weekday: number, startMinute: number, slotCount: number): number | null {
    const day = this.slots.filter((slot) => slot.weekday === weekday)
    const first = day.findIndex((slot) => slot.startMinute === startMinute)
    if (first < 0) return null
    const taken = day.slice(first, first + slotCount)
    const isCut = taken.slice(0, -1).some(({ hasBreakAfter }) => hasBreakAfter)
    return taken.length === slotCount && !isCut ? taken.at(-1)!.endMinute : null
  }

  /**
   * Tells whether a lesson still starts and ends with slots of the grid.
   */
  holds({ weekday, startMinute, endMinute }: Place, slotCount: number) {
    return this.endOf(weekday, startMinute, slotCount) === endMinute
  }

  /**
   * Tells whether a recess comes before the end of a place.
   */
  crossesRecess({ weekday, startMinute, endMinute }: Place) {
    return this.slots.some(
      (slot) =>
        slot.hasRecessAfter &&
        slot.weekday === weekday &&
        startMinute < slot.endMinute &&
        slot.endMinute < endMinute
    )
  }

  /**
   * Tells whether a lesson has at least one place that no recess cuts.
   */
  fitsBetweenRecesses(slotCount: number) {
    return this.slots.some(({ weekday, startMinute }) => {
      const endMinute = this.endOf(weekday, startMinute, slotCount)
      return endMinute !== null && !this.crossesRecess({ weekday, startMinute, endMinute })
    })
  }
}
