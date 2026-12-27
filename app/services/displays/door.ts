import Room from '#models/room'
import { describePublicly } from '#services/displays/public_lesson'
import type SchoolDay from '#services/displays/school_day'
import { readLeavingLessons, readRealLessons } from '#services/schedules'

/**
 * The day of a room, for the display at its door. A lesson that left the room
 * tells where it went.
 */
export async function readDoor(roomId: string, showsTeachers: boolean, school: SchoolDay) {
  const room = await Room.findOrFail(roomId)
  const inside = await readRealLessons(school.day, [roomId])
  const gone = await readLeavingLessons(school.day, roomId)
  return {
    room: room.name,
    lessons: [
      ...inside.map((one) => ({ ...describePublicly(one, showsTeachers), left: null })),
      ...gone.map((one) => ({
        ...describePublicly(one, showsTeachers),
        startMinute: one.planned?.startMinute ?? one.startMinute,
        endMinute: one.planned?.endMinute ?? one.endMinute,
        left: {
          rooms: one.rooms.map(({ name }) => name),
          movedOn: one.planned ? one.date : null,
          startMinute: one.startMinute,
        },
      })),
    ].sort((one, other) => one.startMinute - other.startMinute),
  }
}
