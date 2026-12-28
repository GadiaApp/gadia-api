import { belongsTo } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { ThresholdFollowUpSchema } from '#database/schema'
import Person from '#models/person'

/**
 * Somebody has looked after a pupil who missed too many half-days in a month
 */
export default class ThresholdFollowUp extends ThresholdFollowUpSchema {
  @belongsTo(() => Person, { foreignKey: 'authorId' })
  declare author: BelongsTo<typeof Person>
}
