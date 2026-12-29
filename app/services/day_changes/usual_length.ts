import type DayGrid from '#services/day_grid'

/**
 * The end of a real lesson that would start with this slot, or null when it does not fit. A lesson
 * takes the slots of its timetable. An extra one has none: it keeps its length, and ends with the
 * day at the latest.
 */
export function findEnd(
  grid: DayGrid,
  { weekday, startMinute }: { weekday: number; startMinute: number },
  lesson: { startMinute: number; endMinute: number },
  typical: { slotCount: number } | null
) {
  if (typical) return grid.endOf(weekday, startMinute, typical.slotCount)
  const day = grid.slots.filter((slot) => slot.weekday === weekday)
  const end = startMinute + lesson.endMinute - lesson.startMinute
  const isKnown = day.some((slot) => slot.startMinute === startMinute)
  return isKnown && end <= day.at(-1)!.endMinute ? end : null
}
