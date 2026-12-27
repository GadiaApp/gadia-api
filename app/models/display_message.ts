import type { DateTime } from 'luxon'
import { belongsTo, manyToMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, ManyToMany } from '@adonisjs/lucid/types/relations'
import type { MessagePlace } from '#contracts/displays'
import { DisplayMessageSchema } from '#database/schema'
import Display from '#models/display'
import Person from '#models/person'

export default class DisplayMessage extends DisplayMessageSchema {
  declare place: MessagePlace

  /**
   * Null for an urgent message: it stays until the evening, or until somebody
   * stops it
   */
  declare endsAt: DateTime | null

  /**
   * Without any, the message is for all the displays
   */
  @manyToMany(() => Display, {
    pivotTable: 'display_message_targets',
    pivotForeignKey: 'message_id',
  })
  declare displays: ManyToMany<typeof Display>

  @belongsTo(() => Person, { foreignKey: 'writtenBy' })
  declare author: BelongsTo<typeof Person>
}
