import { column } from '@adonisjs/lucid/orm'
import UuidModel from '#models/uuid_model'
import type { ItemAction, ItemSubject, ItemValues } from '#services/import/plan_types'

/**
 * One line of the preview of an import
 */
export default class ImportItem extends UuidModel {
  @column()
  declare importId: string

  @column()
  declare position: number

  @column()
  declare key: string

  @column()
  declare subject: ItemSubject

  @column()
  declare action: ItemAction

  @column()
  declare reason: string | null

  @column()
  declare fileId: string | null

  @column()
  declare line: number | null

  @column()
  declare ref: string | null

  @column()
  declare label: string

  @column()
  declare values: ItemValues
}
