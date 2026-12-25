import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * The code that the ministry gives to a school: it tells whose files they are.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('import_files', (table) => {
      table.string('school_code', 8).nullable()
    })
    this.schema.alterTable('school_settings', (table) => {
      table.string('official_code', 8).nullable()
    })
  }

  async down() {
    this.schema.raw(`delete from imports where source = 'official'`)
    this.schema.alterTable('import_files', (table) => {
      table.dropColumn('school_code')
    })
    this.schema.alterTable('school_settings', (table) => {
      table.dropColumn('official_code')
    })
  }
}
