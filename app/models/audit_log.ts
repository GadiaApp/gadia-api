import { DateTime } from 'luxon'
import { BaseModel, column } from '@adonisjs/lucid/orm'

export default class AuditLog extends BaseModel {
  @column({ isPrimary: true })
  declare id: number

  @column()
  declare userId: number | null

  @column()
  declare action: string

  @column()
  declare ressourceType: string | null

  @column()
  declare ressourceId: number | null

  @column()
  declare meta: any

  @column()
  declare sensitive: boolean

  @column.dateTime({ autoCreate: true })
  declare createdAt: DateTime
}
