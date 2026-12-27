import { manyToMany } from '@adonisjs/lucid/orm'
import type { ManyToMany } from '@adonisjs/lucid/types/relations'
import type { AlertColor, AlertIcon, AlertKind } from '#contracts/alerts'
import { AlertModelSchema } from '#database/schema'
import Display from '#models/display'

/**
 * What an alert would show, and where
 */
export default class AlertModel extends AlertModelSchema {
  declare kind: AlertKind
  declare icon: AlertIcon
  declare color: AlertColor

  /**
   * How long the end of an alert stays. Null for the others.
   */
  declare minutes: number | null

  @manyToMany(() => Display, { pivotTable: 'alert_model_displays', pivotForeignKey: 'model_id' })
  declare displays: ManyToMany<typeof Display>
}
