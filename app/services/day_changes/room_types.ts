import type { RelationQueryBuilderContract } from '@adonisjs/lucid/types/relations'
import type Lesson from '#models/lesson'
import type Occurrence from '#models/occurrence'
import type RoomType from '#models/room_type'

/**
 * What tells whether the room of a lesson is chosen later
 */
export const withRoomChoice = (lesson: RelationQueryBuilderContract<typeof Lesson, any>) => {
  lesson.preload('rooms').preload('roomType')
}

/**
 * The type among which the room of a lesson is chosen: the timetable gives no room, or keeps one
 * that somebody still has to confirm
 */
export function roomTypeOf({ lesson }: Pick<Occurrence, 'lesson'>): RoomType | null {
  if (!lesson) return null
  const { rooms, roomType, isRoomPending } = lesson
  return rooms.length === 0 || (isRoomPending && rooms.length === 1) ? roomType : null
}

/**
 * The timetable tells of no room yet: it only gives a type, or says that the room will be confirmed.
 * To say which one is not a change, whoever does it.
 */
export const isRoomOpen = (one: Pick<Occurrence, 'lesson'>) =>
  Boolean(one.lesson?.isRoomPending) || roomTypeOf(one) !== null

export const hasOtherRooms = (one: Occurrence) => one.hasOwnRooms && !isRoomOpen(one)

/**
 * The same, for a query on the real lessons
 */
export const HAS_OTHER_ROOMS = `(occurrences.has_own_rooms and not exists (
  select from lessons l where l.id = occurrences.lesson_id and (l.is_room_pending
    or (l.room_type_id is not null
      and not exists (select from lesson_rooms r where r.lesson_id = l.id)))))`
