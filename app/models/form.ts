import { column, hasMany } from '@adonisjs/lucid/orm'
import type { HasMany } from '@adonisjs/lucid/types/relations'
import type { SheetZone } from '#contracts/paper_forms'
import { FormSchema } from '#database/schema'
import FormOption from '#models/form_option'
import FormSheet from '#models/form_sheet'

/**
 * Where the reader looks on the sheets of a form, in ordinary and in large letters
 */
export interface FormZones {
  normal: SheetZone[]

  /**
   * Nothing when the answers do not hold on a page in large letters
   */
  large: SheetZone[] | null
}

/**
 * A form on paper, by which the pupils of a level choose their subjects for a year
 */
export default class Form extends FormSchema {
  @column({ prepare: (value: FormZones | null) => value && JSON.stringify(value) })
  declare zones: FormZones | null

  @hasMany(() => FormOption)
  declare options: HasMany<typeof FormOption>

  @hasMany(() => FormSheet)
  declare sheets: HasMany<typeof FormSheet>
}
