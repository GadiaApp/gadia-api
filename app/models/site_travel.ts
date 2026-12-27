import { column } from '@adonisjs/lucid/orm'
import UuidModel from '#models/uuid_model'

/**
 * Time needed between two sites, the same in both directions. The first
 * identifier is the lowest one.
 */
export default class SiteTravel extends UuidModel {
  @column()
  declare siteId: string

  @column()
  declare otherSiteId: string

  @column()
  declare minutes: number
}
