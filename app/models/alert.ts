import type { DateTime } from 'luxon'
import { belongsTo } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import type { AlertColor, AlertIcon, AlertKind } from '#contracts/alerts'
import { AlertSchema } from '#database/schema'
import Person from '#models/person'

/**
 * Alert that was started, with the texts of this moment
 */
export default class Alert extends AlertSchema {
  declare kind: AlertKind
  declare icon: AlertIcon
  declare color: AlertColor
  declare overIcon: AlertIcon

  declare endedAt: DateTime | null

  @belongsTo(() => Person, { foreignKey: 'startedBy' })
  declare author: BelongsTo<typeof Person>
}
