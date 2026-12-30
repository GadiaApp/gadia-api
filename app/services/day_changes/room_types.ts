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
 * The type among which the room of a lesson is chosen, when the timetable gives no room
 */
export const roomTypeOf = ({ lesson }: Pick<Occurrence, 'lesson'>): RoomType | null =>
  lesson?.rooms.length === 0 ? lesson.roomType : null

/**
 * A room that was chosen among a type is not another one: the timetable gave none
 */
export const hasOtherRooms = (one: Occurrence) => one.hasOwnRooms && roomTypeOf(one) === null

/**
 * The same, for a query on the real lessons
 */
export const HAS_OTHER_ROOMS = `(occurrences.has_own_rooms and not exists (
  select from lessons l where l.id = occurrences.lesson_id and l.room_type_id is not null
    and not exists (select from lesson_rooms r where r.lesson_id = l.id)))`
