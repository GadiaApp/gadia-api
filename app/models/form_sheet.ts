import { belongsTo } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import type { ReviewReason } from '#contracts/paper_forms'
import { FormSheetSchema } from '#database/schema'
import Form from '#models/form'
import Person from '#models/person'

/**
 * The sheet of a pupil. Its number is all that the paper says to a machine.
 */
export default class FormSheet extends FormSheetSchema {
  /**
   * Why a person has to look at it. Nothing once it is settled, or before it comes back.
   */
  declare review: ReviewReason[] | null

  /**
   * The chosen subjects, in the order of the paper. Empty when the pupil chose nothing.
   */
  declare answer: string[] | null

  @belongsTo(() => Form)
  declare form: BelongsTo<typeof Form>

  @belongsTo(() => Person, { foreignKey: 'pupilId' })
  declare pupil: BelongsTo<typeof Person>
}
