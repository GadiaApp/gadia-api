import { hasMany } from '@adonisjs/lucid/orm'
import type { HasMany } from '@adonisjs/lucid/types/relations'
import { ElectiveSettingSchema } from '#database/schema'
import ElectiveOffer from '#models/elective_offer'

/**
 * How the groups of the chosen subjects of a level are made
 */
export default class ElectiveSetting extends ElectiveSettingSchema {
  @hasMany(() => ElectiveOffer)
  declare offers: HasMany<typeof ElectiveOffer>
}
