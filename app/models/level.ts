import { column } from '@adonisjs/lucid/orm'
import UuidModel from '#models/uuid_model'

export default class Level extends UuidModel {
  @column()
  declare name: string

  @column()
  declare position: number
}
