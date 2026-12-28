import { belongsTo, column } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import type { LetterContent } from '#contracts/letters'
import { LetterSchema } from '#database/schema'
import Person from '#models/person'

/**
 * Letter that was made about a pupil, as its readers have it
 */
export default class Letter extends LetterSchema {
  @column({ prepare: (value: LetterContent) => JSON.stringify(value) })
  declare content: LetterContent

  @belongsTo(() => Person, { foreignKey: 'authorId' })
  declare author: BelongsTo<typeof Person>
}
