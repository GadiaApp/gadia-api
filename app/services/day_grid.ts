import type { ModelAttributes } from '@adonisjs/lucid/types/model'
import { InvalidSlots } from '#exceptions/timetable_exceptions'
import type DaySlot from '#models/day_slot'
import type { SlotStarts } from '#models/day_slot'

export type Slot = Pick<
  ModelAttributes<DaySlot>,
  'weekday' | 'startMinute' | 'endMinute' | 'countedMinutes' | 'hasBreakAfter'
> & {
  /**
   * A recess, that a school can forbid its lessons to cross
   */
  hasRecessAfter?: boolean

  /**
   * Another step of the hour of lesson that began before it
   */
  continuesHour?: boolean

  /**
   * All the lessons, unless it is said
   */
  starts?: SlotStarts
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

  /**
   * How many slots make an hour of lesson
   */
  readonly stepsPerHour: number

  constructor(slots: Slot[]) {
    this.slots = slots.toSorted(byTime)
    this.stepsPerHour = this.countSteps()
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

  private countSteps() {
    const sizes = [...this.slots.keys()].filter((index) => !this.slots[index].continuesHour)
    const ends = [...sizes.slice(1), this.slots.length]
    return Math.max(1, ...sizes.map((first, index) => ends[index] - first))
  }

  /**
   * How many slots a place takes, even in part
   */
  countIn({ weekday, startMinute, endMinute }: Place) {
    return this.slots.filter(
      (slot) =>
        slot.weekday === weekday && slot.startMinute < endMinute && startMinute < slot.endMinute
    ).length
  }

  private isUneven(slotCount: number) {
    return slotCount % this.stepsPerHour !== 0
  }

  /**
   * Tells whether a lesson would start inside an hour where the school does not want it.
   */
  hasForbiddenStart(
    { weekday, startMinute }: Pick<Place, 'weekday' | 'startMinute'>,
    slotCount: number
  ) {
    const slot = this.slots.find(
      (one) => one.weekday === weekday && one.startMinute === startMinute
    )
    return slot?.starts === 'none' || (slot?.starts === 'uneven' && !this.isUneven(slotCount))
  }

  /**
   * Tells whether a lesson starts even where the lessons of whole hours do not.
   */
  startsAnywhere(slotCount: number) {
    return this.isUneven(slotCount) && this.slots.some(({ starts }) => starts === 'uneven')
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
      const place = { weekday, startMinute }
      if (endMinute === null || this.hasForbiddenStart(place, slotCount)) return false
      return !this.crossesRecess({ ...place, endMinute })
    })
  }
}
