import { belongsTo, column } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { dayColumn } from '#models/day_column'
import Person from '#models/person'
import UuidModel from '#models/uuid_model'

export default class TeacherAbsence extends UuidModel {
  @column()
  declare teacherId: string

  @dayColumn()
  declare startsOn: string

  @column()
  declare startMinute: number

  @dayColumn()
  declare endsOn: string

  @column()
  declare endMinute: number

  /**
   * Can tell about the health of somebody: encrypted, and only read by the
   * management
   */
  @column({ serializeAs: null })
  declare sealedReason: Buffer | null

  @column()
  declare declaredBy: string

  @belongsTo(() => Person, { foreignKey: 'teacherId' })
  declare teacher: BelongsTo<typeof Person>
}
