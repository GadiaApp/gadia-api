import { hasMany } from '@adonisjs/lucid/orm'
import type { HasMany } from '@adonisjs/lucid/types/relations'
import { TransitNetworkSchema } from '#database/schema'
import TransitStation from '#models/transit_station'

/**
 * A transit network that the school follows
 */
export default class TransitNetwork extends TransitNetworkSchema {
  @hasMany(() => TransitStation, { foreignKey: 'networkId' })
  declare stations: HasMany<typeof TransitStation>
}
