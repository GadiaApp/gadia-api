import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * What the ministry asks for: the national number and the birth place of a
 * pupil, and the staff number of a teacher, which is encrypted.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('people', (table) => {
      table.string('national_number', 11).nullable().unique()
      table.string('birth_place', 100).nullable()
      table.text('staff_number').nullable()
    })
  }

  async down() {
    this.schema.alterTable('people', (table) => {
      table.dropColumns('national_number', 'birth_place', 'staff_number')
    })
  }
}
