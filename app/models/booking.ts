import { belongsTo } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { BookingSchema } from '#database/schema'
import Equipment from '#models/equipment'
import Person from '#models/person'
import Room from '#models/room'

export const BOOKING_KINDS = ['closure', 'booking'] as const
export type BookingKind = (typeof BOOKING_KINDS)[number]
export type BookingState = 'asked' | 'accepted' | 'refused'

/**
 * A room that is closed, or a room or a piece of equipment that somebody keeps for a period. A
 * booking counts once it is accepted.
 */
export default class Booking extends BookingSchema {
  declare kind: BookingKind
  declare state: BookingState

  /**
   * Missing when a piece of equipment is booked
   */
  declare roomId: string | null

  @belongsTo(() => Room)
  declare room: BelongsTo<typeof Room>

  @belongsTo(() => Equipment)
  declare equipment: BelongsTo<typeof Equipment>

  @belongsTo(() => Person, { foreignKey: 'askedBy' })
  declare author: BelongsTo<typeof Person>
}
