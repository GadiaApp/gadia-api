import { belongsTo, hasMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, HasMany } from '@adonisjs/lucid/types/relations'
import type { ScanProblem } from '#contracts/paper_forms'
import { FormScanSchema } from '#database/schema'
import Form from '#models/form'
import FormPage from '#models/form_page'

/**
 * A file that a copier gave. It is erased once it is read.
 */
export default class FormScan extends FormScanSchema {
  /**
   * "refused": something has to change in the file. "failed": Gadia could not read it, and can try again.
   */
  declare state: 'reading' | 'read' | 'refused' | 'failed'
  declare problem: ScanProblem | null

  @belongsTo(() => Form)
  declare form: BelongsTo<typeof Form>

  @hasMany(() => FormPage, { foreignKey: 'scanId' })
  declare pages: HasMany<typeof FormPage>
}
