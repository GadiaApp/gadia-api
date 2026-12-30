import type Occurrence from '#models/occurrence'
import type DaySnapshot from '#services/day_changes/snapshot'

const idsOf = (rows: { id: string }[]) => rows.map(({ id }) => id)

/**
 * Finds the cancelled lessons that cannot come back at their time, because their teacher, their
 * room or their pupils are now taken: somebody has to look at them.
 */
export function findBlocked(lessons: Occurrence[], snapshot: DaySnapshot) {
  return lessons.filter((one) => {
    const { heldOn, startMinute, endMinute } = one
    const people = { teacherIds: idsOf(one.teachers), groupIds: idsOf(one.groups) }
    const moment = { heldOn, startMinute, endMinute, roomIds: idsOf(one.rooms) }
    const isUsual =
      !one.isExtra && !one.isMoved && !one.hasOwnTeachers && !one.hasOwnGroups && !one.hasOwnRooms
    const clashes = snapshot.checkReturn({ ...moment, ...people }, [one.id], isUsual)
    return !snapshot.isOpen(heldOn) || clashes.length > 0
  })
}
