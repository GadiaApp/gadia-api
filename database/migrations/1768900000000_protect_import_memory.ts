import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Who sent each file, and digests that need the key of the instance. Those made
 * without it cannot be converted. The files that wait are sent again.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.raw('delete from import_columns')
    this.schema.raw('delete from imported_values')
    this.schema.raw('delete from import_files')
    this.schema.alterTable('import_files', (table) => {
      table.uuid('uploader_id').notNullable().references('id').inTable('people')
    })
  }

  async down() {
    this.schema.alterTable('import_files', (table) => {
      table.dropColumn('uploader_id')
    })
  }
}
