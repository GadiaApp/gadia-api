import { belongsTo } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { GuardianshipSchema } from '#database/schema'
import Person from '#models/person'

/**
 * - full: reads and acts
 * - follow: reads the school documents, without acting
 * - none: nothing, for instance after a court decision
 */
export type GuardianAccess = 'full' | 'follow' | 'none'

export default class Guardianship extends GuardianshipSchema {
  declare access: GuardianAccess

  @belongsTo(() => Person, { foreignKey: 'pupilId' })
  declare pupil: BelongsTo<typeof Person>

  @belongsTo(() => Person, { foreignKey: 'guardianId' })
  declare guardian: BelongsTo<typeof Person>
}
