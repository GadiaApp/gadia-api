import { belongsTo } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { ExemptionSchema } from '#database/schema'
import Subject from '#models/subject'

/**
 * A subject that a pupil does not take part in for some time
 */
export default class Exemption extends ExemptionSchema {
  @belongsTo(() => Subject)
  declare subject: BelongsTo<typeof Subject>
}
