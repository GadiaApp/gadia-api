import { belongsTo } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { TransitStationSchema } from '#database/schema'
import TransitNetwork from '#models/transit_network'

/**
 * A place where people get in, with all its platforms
 */
export default class TransitStation extends TransitStationSchema {
  @belongsTo(() => TransitNetwork, { foreignKey: 'networkId' })
  declare network: BelongsTo<typeof TransitNetwork>
}
