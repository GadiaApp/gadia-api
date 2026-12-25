import { column, manyToMany } from '@adonisjs/lucid/orm'
import type { ManyToMany } from '@adonisjs/lucid/types/relations'
import RoomType from '#models/room_type'
import UuidModel from '#models/uuid_model'

export default class Room extends UuidModel {
  @column()
  declare siteId: string

  @column()
  declare name: string

  /**
   * May stay unknown, until a timetable is calculated
   */
  @column()
  declare capacity: number | null

  @column()
  declare isActive: boolean

  @manyToMany(() => RoomType, { pivotTable: 'room_type_links' })
  declare types: ManyToMany<typeof RoomType>
}
