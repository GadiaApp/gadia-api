import { belongsTo, column } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { TeacherAbsenceSchema } from '#database/schema'
import Person from '#models/person'

export default class TeacherAbsence extends TeacherAbsenceSchema {
  declare kind: 'absence' | 'duty'

  /**
   * Can tell about the health of somebody: encrypted, and only read by the
   * management
   */
  @column({ serializeAs: null })
  declare sealedReason: Buffer | null

  @belongsTo(() => Person, { foreignKey: 'teacherId' })
  declare teacher: BelongsTo<typeof Person>
}
