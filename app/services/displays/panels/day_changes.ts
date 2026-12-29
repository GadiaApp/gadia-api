import vine from '@vinejs/vine'
import { definePanel } from '#services/displays/panel'
import { describePublicly } from '#services/displays/public_lesson'
import { readDecidedChanges, type RealLesson } from '#services/schedules'

const settings = vine.create({})

/**
 * What the pupils have to know first: a lesson that does not take place, then one
 * at another time, in another room, or with somebody else.
 */
function changeOf(one: RealLesson) {
  if (one.isCancelled) return 'cancelled' as const
  if (one.isExtra) return 'added' as const
  if (one.planned) return 'moved' as const
  if (one.hasOtherRooms) return 'room' as const
  return 'substitute' as const
}

/**
 * Lessons of today that are not as usual, from now. It never says why, and only
 * shows what somebody has decided. Without any change, it still says so while there
 * are lessons left: it is good to know.
 */
export default definePanel({
  check: (values) => settings.validate(values),
  async read(_settings, { school }) {
    const lessons = await readDecidedChanges(school.day)
    const lines = lessons.map((one) => ({
      ...describePublicly(one, false),
      change: changeOf(one),
      rooms: one.isCancelled ? [] : one.rooms.map(({ name }) => name),
      movedOn: one.planned && !one.isExtra ? one.date : null,
      usualStartMinute:
        one.planned?.date === school.day && !one.isExtra ? one.planned.startMinute : null,
    }))
    const isAhead = ({ movedOn, usualStartMinute, endMinute }: (typeof lines)[number]) =>
      (usualStartMinute !== null && usualStartMinute > school.minute) ||
      ((movedOn === null || movedOn === school.day) && endMinute > school.minute)
    const timeOf = (line: (typeof lines)[number]) => line.usualStartMinute ?? line.startMinute
    return {
      kind: 'day_changes' as const,
      hasLessonsLeft: school.hoursFromNow(1).length > 0,
      changes: lines.filter(isAhead).sort((one, other) => timeOf(one) - timeOf(other)),
    }
  },
  isEmpty: ({ changes, hasLessonsLeft }) => changes.length === 0 && !hasLessonsLeft,
  empty: { kind: 'day_changes' as const, hasLessonsLeft: false, changes: [] },
})
