import vine from '@vinejs/vine'
import Room from '#models/room'
import { readTakenRooms } from '#services/bookings/room_bookings'
import { definePanel } from '#services/displays/panel'
import { describePublicly } from '#services/displays/public_lesson'
import { byLabel } from '#services/names'

const settings = vine.create({
  roomIds: vine.array(vine.string().uuid()).distinct().minLength(1).maxLength(40),
  hours: vine.number().withoutDecimals().range([2, 3]),
  showsTeachers: vine.boolean({ strict: true }),
})

/**
 * Lessons of some rooms, for the current hour and the next ones of the day. A
 * room that was closed since is no longer shown.
 */
export default definePanel({
  check: (values) => settings.validate(values),
  async read({ roomIds, hours, showsTeachers }, { school }) {
    const rooms = await Room.query().whereIn('id', roomIds).where('isActive', true)
    const shown = school.hoursFromNow(hours)
    const lessons = shown.length > 0 ? await school.readLessons(roomIds) : []
    return {
      kind: 'room_lessons' as const,
      hours: shown,
      rooms: rooms.map(({ id, name }) => ({ id, name })).sort(byLabel),
      taken: shown.length > 0 ? await readTakenRooms(school.day, roomIds) : [],
      lessons: lessons
        .filter(({ endMinute }) => endMinute > school.minute)
        .flatMap((one) =>
          one.rooms
            .filter(({ id }) => roomIds.includes(id))
            .map(({ id }) => ({ roomId: id, ...describePublicly(one, showsTeachers) }))
        ),
    }
  },
  isEmpty: ({ hours, rooms }) => hours.length === 0 || rooms.length === 0,
  empty: { kind: 'room_lessons' as const, hours: [], rooms: [], taken: [], lessons: [] },
})
