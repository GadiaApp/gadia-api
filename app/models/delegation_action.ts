import { BaseModel, column } from '@adonisjs/lucid/orm'
import type { Action } from '#contracts/rights'

/**
 * One of the rights of a loan. The loan and the right make its key.
 */
export default class DelegationAction extends BaseModel {
  @column({ isPrimary: true })
  declare delegationId: string

  @column()
  declare action: Action
}
