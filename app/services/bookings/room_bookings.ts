import Booking from '#models/booking'
import type { Days } from '#services/day_changes/snapshot'

const WHOLE_DAY = 24 * 60

/**
 * Reads what keeps the rooms for something else than a lesson: the bookings that were accepted, and
 * the closures.
 */
export function readRoomBookings({ from, to }: Days, roomIds?: string[]) {
  const query = Booking.query()
    .whereNotNull('roomId')
    .where('state', 'accepted')
    .where('startsOn', '<=', to)
    .where('endsOn', '>=', from)
    .preload('room')
    .orderBy('startsOn')
    .orderBy('startMinute')
    .orderBy('id')
  if (roomIds) query.whereIn('roomId', roomIds)
  return query
}

/**
 * When each room is kept on a day. Nothing says why: everybody who passes by can read it.
 */
export async function readTakenRooms(day: string, roomIds?: string[]) {
  const bookings = await readRoomBookings({ from: day, to: day }, roomIds)
  return bookings.map((one) => ({
    roomId: one.roomId!,
    kind: one.kind,
    startMinute: one.startsOn === day ? one.startMinute : 0,
    endMinute: one.endsOn === day ? one.endMinute : WHOLE_DAY,
  }))
}
