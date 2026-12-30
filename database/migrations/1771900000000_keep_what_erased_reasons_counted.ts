import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * The reason of an absence is erased after a year. The half-days of that time must not change:
 * whether the reason counted stays, and it tells nothing about the pupil.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('absences', (table) => {
      table.boolean('was_counted')
    })
  }

  async down() {
    this.schema.alterTable('absences', (table) => {
      table.dropColumn('was_counted')
    })
  }
}
