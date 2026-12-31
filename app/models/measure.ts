import { belongsTo, column, hasMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, HasMany } from '@adonisjs/lucid/types/relations'
import type { Decider, MeasureState, MeasureType } from '#contracts/pupil_record'
import { MeasureSchema } from '#database/schema'
import Person from '#models/person'
import RecordSignature from '#models/record_signature'
import Room from '#models/room'

/**
 * A punishment or a sanction, always for one pupil. "shownFrom" is null as long as somebody holds
 * it back from the family, and "erasedOn" is the last day when it can be read.
 */
export default class Measure extends MeasureSchema {
  @column()
  declare type: MeasureType

  @column()
  declare state: MeasureState

  @column()
  declare decidedBy: Decider | null

  @belongsTo(() => Person, { foreignKey: 'authorId' })
  declare author: BelongsTo<typeof Person>

  @belongsTo(() => Person, { foreignKey: 'pronouncedBy' })
  declare pronouncer: BelongsTo<typeof Person>

  @belongsTo(() => Person, { foreignKey: 'supervisorId' })
  declare supervisor: BelongsTo<typeof Person>

  @belongsTo(() => Room)
  declare room: BelongsTo<typeof Room>

  @hasMany(() => RecordSignature)
  declare signatures: HasMany<typeof RecordSignature>
}
