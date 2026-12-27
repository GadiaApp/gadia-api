import { ImportItemSchema } from '#database/schema'
import type { ItemAction, ItemSubject, ItemValues } from '#services/import/plan_types'

/**
 * One line of the preview of an import
 */
export default class ImportItem extends ImportItemSchema {
  declare subject: ItemSubject

  declare action: ItemAction

  declare values: ItemValues
}
