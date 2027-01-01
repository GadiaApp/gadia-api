import { belongsTo, column } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import type { PageReading, ReadBox, UnreadableReason } from '#contracts/paper_forms'
import { FormPageSchema } from '#database/schema'
import FormScan from '#models/form_scan'
import FormSheet from '#models/form_sheet'

/**
 * A page of a scan. An unreadable one can be linked to its sheet by a person.
 */
export default class FormPage extends FormPageSchema {
  declare status: PageReading['status']
  declare reason: UnreadableReason | null

  @column({ prepare: (value: ReadBox[] | null) => value && JSON.stringify(value) })
  declare boxes: ReadBox[] | null

  @belongsTo(() => FormScan, { foreignKey: 'scanId' })
  declare scan: BelongsTo<typeof FormScan>

  @belongsTo(() => FormSheet, { foreignKey: 'sheetId' })
  declare sheet: BelongsTo<typeof FormSheet>
}
