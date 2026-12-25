import { column } from '@adonisjs/lucid/orm'
import UuidModel from '#models/uuid_model'

export default class RoomType extends UuidModel {
  @column()
  declare name: string
}
