import { belongsTo, column } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { dayColumn } from '#models/day_column'
import Person from '#models/person'
import UuidModel from '#models/uuid_model'

/**
 * - full: reads and acts
 * - follow: reads the school documents, without acting
 * - none: nothing, for instance after a court decision
 */
export type GuardianAccess = 'full' | 'follow' | 'none'

export default class Guardianship extends UuidModel {
  @column()
  declare pupilId: string

  @column()
  declare guardianId: string

  @column()
  declare access: GuardianAccess

  @dayColumn()
  declare startsOn: string

  @dayColumn()
  declare endsOn: string | null

  @belongsTo(() => Person, { foreignKey: 'pupilId' })
  declare pupil: BelongsTo<typeof Person>

  @belongsTo(() => Person, { foreignKey: 'guardianId' })
  declare guardian: BelongsTo<typeof Person>
}
