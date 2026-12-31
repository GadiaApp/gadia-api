import { belongsTo } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { RecordSignatureSchema } from '#database/schema'
import Person from '#models/person'

/**
 * A guardian has read a measure or a word of the notebook. It does not mean that they agree.
 */
export default class RecordSignature extends RecordSignatureSchema {
  @belongsTo(() => Person, { foreignKey: 'guardianId' })
  declare guardian: BelongsTo<typeof Person>
}
