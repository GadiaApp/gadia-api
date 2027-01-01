import { belongsTo } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { FormSheetSchema } from '#database/schema'
import Form from '#models/form'
import Person from '#models/person'

/**
 * The sheet of a pupil. Its number is all that the paper says to a machine.
 */
export default class FormSheet extends FormSheetSchema {
  @belongsTo(() => Form)
  declare form: BelongsTo<typeof Form>

  @belongsTo(() => Person, { foreignKey: 'pupilId' })
  declare pupil: BelongsTo<typeof Person>
}
