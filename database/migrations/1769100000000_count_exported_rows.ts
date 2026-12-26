import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * How many lines left the application for a spreadsheet. Empty for a list that
 * was only shown.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('data_accesses', (table) => {
      table.integer('exported_rows').nullable()
    })
  }

  async down() {
    this.schema.alterTable('data_accesses', (table) => {
      table.dropColumn('exported_rows')
    })
  }
}
