import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * How many minutes after the start of a lesson the school life sees that nobody has called it
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('school_settings', (table) => {
      table.integer('roll_call_delay').notNullable().defaultTo(15)
    })
  }

  async down() {
    this.schema.alterTable('school_settings', (table) => {
      table.dropColumn('roll_call_delay')
    })
  }
}
