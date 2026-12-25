import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Tells who made the last change to someone whose own change is refused.
 */
export default class extends BaseSchema {
  protected tableName = 'courses'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.uuid('changed_by').nullable().references('id').inTable('people')
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => table.dropColumn('changed_by'))
  }
}
