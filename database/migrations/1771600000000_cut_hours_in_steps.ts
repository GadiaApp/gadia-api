import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * An hour of lesson can be cut in steps, so that a lesson lasts an hour and a half. A row of
 * "day_slots" is then a step: the first one of an hour, or one that continues it.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('school_years', (table) => {
      table.integer('steps_per_hour').notNullable().defaultTo(1)
      table.check('steps_per_hour in (1, 2, 4)', [], 'school_years_steps_per_hour')
    })
    this.schema.alterTable('day_slots', (table) => {
      table.boolean('continues_hour').notNullable().defaultTo(false)
      table.boolean('is_start_forbidden').notNullable().defaultTo(false)
      table.check('continues_hour or not is_start_forbidden', [], 'day_slots_hour_can_start')
    })
  }

  async down() {
    this.schema.alterTable('day_slots', (table) =>
      table.dropColumns('continues_hour', 'is_start_forbidden')
    )
    this.schema.alterTable('school_years', (table) => table.dropColumn('steps_per_hour'))
  }
}
