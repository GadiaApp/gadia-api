import type { PlannedOccurrence } from '#services/occurrences/plan'

type Held = Pick<
  PlannedOccurrence,
  'heldOn' | 'startMinute' | 'endMinute' | 'isCancelled' | 'teacherIds' | 'groupIds' | 'roomIds'
>

export type ClashCode = 'teacher_busy' | 'pupils_busy' | 'room_busy'

export type SharesPupils = (first: string[], second: string[], day: string) => boolean

const meets = (one: Held, other: Held) =>
  !one.isCancelled &&
  !other.isCancelled &&
  one.heldOn === other.heldOn &&
  one.startMinute < other.endMinute &&
  other.startMinute < one.endMinute

/**
 * Tells why two real lessons cannot take place at once.
 */
export function findClashes(one: Held, other: Held, sharesPupils: SharesPupils): ClashCode[] {
  if (!meets(one, other)) return []
  const codes: ClashCode[] = []
  if (one.teacherIds.some((id) => other.teacherIds.includes(id))) codes.push('teacher_busy')
  if (one.roomIds.some((id) => other.roomIds.includes(id))) codes.push('room_busy')
  if (sharesPupils(one.groupIds, other.groupIds, one.heldOn)) codes.push('pupils_busy')
  return codes
}
