import { column } from '@adonisjs/lucid/orm'
import UuidModel from '#models/uuid_model'

export default class Subject extends UuidModel {
  @column()
  declare name: string

  @column()
  declare shortName: string

  /**
   * Code of the national list, when the school knows it
   */
  @column()
  declare code: string | null

  /**
   * Number of one of the colours of the design system, from 1 to 14
   */
  @column()
  declare colour: number

  @column()
  declare isActive: boolean
}
