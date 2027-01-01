import { belongsTo } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { PupilTrainingSchema } from '#database/schema'
import Training from '#models/training'

/**
 * Training that somebody noted for a pupil and a year
 */
export default class PupilTraining extends PupilTrainingSchema {
  @belongsTo(() => Training)
  declare training: BelongsTo<typeof Training>
}
