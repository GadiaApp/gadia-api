import type { Place, Slot } from '#services/day_grid'

const SHORTEST_LUNCH = 30
const USUAL_NOON = 750

/**
 * Tells the mornings from the afternoons. The longest pause of a day separates
 * them when it can be a lunch, otherwise half past twelve does.
 */
export default class HalfDays {
  private noons = new Map<number, number>()
  private slots: Slot[]

  /**
   * How many half-days of the week have slots
   */
  readonly count: number

  constructor(slots: Slot[]) {
    this.slots = slots
    for (let weekday = 1; weekday <= 7; weekday++) {
      const day = slots.filter((slot) => slot.weekday === weekday)
      const pauses = day.slice(1).map(({ startMinute }, index) => ({
        noon: startMinute,
        length: startMinute - day[index].endMinute,
      }))
      const longest = pauses.reduce((best, pause) => (pause.length > best.length ? pause : best), {
        noon: USUAL_NOON,
        length: SHORTEST_LUNCH - 1,
      })
      this.noons.set(weekday, longest.noon)
    }
    this.count = new Set(slots.map((slot) => this.of(slot.weekday, slot.startMinute))).size
  }

  /**
   * Two numbers for each day, in the order of the week
   */
  of(weekday: number, startMinute: number) {
    return weekday * 2 + (startMinute >= this.noons.get(weekday)! ? 1 : 0)
  }

  /**
   * Tells whether the second place starts with the slot just after the first one,
   * in the same half-day.
   */
  follows(first: Place, second: Place) {
    const { weekday, startMinute, endMinute } = first
    if (this.of(weekday, startMinute) !== this.of(second.weekday, second.startMinute)) return false
    const next = this.slots.find(
      (slot) => slot.weekday === weekday && slot.startMinute >= endMinute
    )
    return next?.startMinute === second.startMinute
  }
}
