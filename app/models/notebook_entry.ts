import { belongsTo, column, hasMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, HasMany } from '@adonisjs/lucid/types/relations'
import type { EntryKind } from '#contracts/pupil_record'
import { NotebookEntrySchema } from '#database/schema'
import Person from '#models/person'
import RecordSignature from '#models/record_signature'

/**
 * A word from the school to the family of a pupil
 */
export default class NotebookEntry extends NotebookEntrySchema {
  @column()
  declare kind: EntryKind

  @belongsTo(() => Person, { foreignKey: 'authorId' })
  declare author: BelongsTo<typeof Person>

  @hasMany(() => RecordSignature, { foreignKey: 'entryId' })
  declare signatures: HasMany<typeof RecordSignature>
}
