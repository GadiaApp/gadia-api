import { manyToMany } from '@adonisjs/lucid/orm'
import type { ManyToMany } from '@adonisjs/lucid/types/relations'
import { RoomSchema } from '#database/schema'
import RoomType from '#models/room_type'

export default class Room extends RoomSchema {
  /**
   * May stay unknown, until a timetable is calculated
   */
  declare capacity: number | null

  @manyToMany(() => RoomType, { pivotTable: 'room_type_links' })
  declare types: ManyToMany<typeof RoomType>
}
