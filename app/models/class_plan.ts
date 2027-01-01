import { column } from '@adonisjs/lucid/orm'
import type { ClassPlanContent } from '#contracts/class_plan'
import { ClassPlanSchema } from '#database/schema'

/**
 * Classes that are proposed for a level. Nobody is in them before somebody applies them.
 */
export default class ClassPlan extends ClassPlanSchema {
  @column({ prepare: (value: ClassPlanContent) => JSON.stringify(value) })
  declare content: ClassPlanContent
}
