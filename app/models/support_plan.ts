import { column } from '@adonisjs/lucid/orm'
import type { PlanType } from '#contracts/pupil_record'
import { SupportPlanSchema } from '#database/schema'

/**
 * What the teachers of a pupil adapt. Its type already tells something about health: only those
 * who write it, and the family, read it.
 */
export default class SupportPlan extends SupportPlanSchema {
  @column()
  declare type: PlanType

  @column({ prepare: (value: string[]) => JSON.stringify(value) })
  declare adjustments: string[]
}
