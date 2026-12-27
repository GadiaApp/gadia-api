import type { SolverDaySlots } from '#contracts/solver'
import type { Slot } from '#services/day_grid'
import { crosses } from '#services/week_board/actor_rules'

interface Hours {
  weekday: number
  startMinute: number
  endMinute: number
}

/**
 * Slots of the grid that somebody or a room cannot use, or avoids.
 */
export default class HourTable {
  private taken = new Map<string, Set<Slot>>()

  constructor(
    private slots: Slot[],
    private nameOfDay: (weekday: number) => string
  ) {}

  /**
   * Marks every slot that these hours touch.
   */
  add(targetId: string, hours: Hours) {
    this.addWhere(targetId, (slot) => slot.weekday === hours.weekday && crosses(slot, hours))
  }

  addWhere(targetId: string, isTaken: (slot: Slot) => boolean) {
    const slots = this.taken.get(targetId) ?? new Set()
    for (const slot of this.slots) if (isTaken(slot)) slots.add(slot)
    this.taken.set(targetId, slots)
  }

  of(targetId: string): SolverDaySlots[] {
    const slots = this.taken.get(targetId) ?? new Set()
    const weekdays = [...new Set(this.slots.map(({ weekday }) => weekday))]
    return weekdays.flatMap((weekday) => {
      const day = this.slots.filter((slot) => slot.weekday === weekday)
      const ranks = day.flatMap((slot, rank) => (slots.has(slot) ? [rank] : []))
      return ranks.length > 0 ? [{ dayId: this.nameOfDay(weekday), slots: ranks }] : []
    })
  }
}
