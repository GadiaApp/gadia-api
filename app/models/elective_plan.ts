import { column } from '@adonisjs/lucid/orm'
import { ElectivePlanSchema } from '#database/schema'
import type { ElectiveContent } from '#services/year_plan/elective_groups'

/**
 * Groups that are proposed for a level. Nobody is in them before somebody applies them.
 */
export default class ElectivePlan extends ElectivePlanSchema {
  @column({ prepare: (value: ElectiveContent) => JSON.stringify(value) })
  declare content: ElectiveContent
}
