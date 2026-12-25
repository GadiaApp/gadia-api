import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Tells who made the last change to someone whose own change is refused. The
 * line about a teacher names every group of the course, which can be long.
 */
export default class extends BaseSchema {
  protected tableName = 'courses'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.uuid('changed_by').nullable().references('id').inTable('people')
    })
    this.schema.alterTable('security_events', (table) => {
      table.text('detail').nullable().alter()
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => table.dropColumn('changed_by'))
  }
}
