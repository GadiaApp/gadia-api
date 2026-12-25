import { column } from '@adonisjs/lucid/orm'
import { dayColumn } from '#models/day_column'
import UuidModel from '#models/uuid_model'

export default class Term extends UuidModel {
  @column()
  declare termPlanId: string

  @column()
  declare name: string

  @dayColumn()
  declare startsOn: string

  @dayColumn()
  declare endsOn: string
}
