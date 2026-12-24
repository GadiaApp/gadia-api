import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * One instance serves one school: "is_only" accepts a single row.
 */
export default class extends BaseSchema {
  protected tableName = 'school_settings'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.uuid('id').primary()
      table.boolean('is_only').notNullable().defaultTo(true).unique()
      table.string('name').nullable()
      table.uuid('logo_id').nullable().references('id').inTable('stored_files')
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.check('is_only')
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
