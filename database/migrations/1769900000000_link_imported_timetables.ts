import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * The draft that an import has filled, to open it afterwards. It can be deleted
 * without the history of the import.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('imports', (table) => {
      table
        .uuid('timetable_id')
        .nullable()
        .references('id')
        .inTable('timetables')
        .onDelete('SET NULL')
        .index()
    })
  }

  async down() {
    this.schema.alterTable('imports', (table) => {
      table.dropColumn('timetable_id')
    })
  }
}
