import { belongsTo, hasMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, HasMany } from '@adonisjs/lucid/types/relations'
import { RollCallSchema } from '#database/schema'
import Attendance from '#models/attendance'
import Person from '#models/person'

/**
 * Exists as soon as one pupil is noted. It is only done once somebody has finished it.
 */
export default class RollCall extends RollCallSchema {
  @belongsTo(() => Person, { foreignKey: 'finishedBy' })
  declare finisher: BelongsTo<typeof Person>

  @hasMany(() => Attendance)
  declare attendances: HasMany<typeof Attendance>
}
