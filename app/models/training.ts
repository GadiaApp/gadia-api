import { belongsTo } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { TrainingSchema } from '#database/schema'
import Level from '#models/level'

/**
 * A way to follow a level: general, or one of the technological series. "nextId" is the one that
 * usually comes after it, in the level above.
 */
export default class Training extends TrainingSchema {
  @belongsTo(() => Level)
  declare level: BelongsTo<typeof Level>
}
