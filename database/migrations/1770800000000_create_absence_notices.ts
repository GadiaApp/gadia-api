import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Who was warned of an absence, by whom and when. A mail is only planned here: the job that
 * sends it checks everything again. An absence with a notice is voided and never deleted: the
 * school has to know that it warned a family by mistake.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('absence_notices', (table) => {
      table.uuid('id').primary()
      table
        .uuid('absence_id')
        .notNullable()
        .references('id')
        .inTable('absences')
        .onDelete('RESTRICT')
        .index()
      table.uuid('recipient_id').notNullable().references('id').inTable('people').index()
      table.uuid('sender_id').notNullable().references('id').inTable('people')
      table.boolean('is_mailed').notNullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
    })
    this.schema.alterTable('absence_statements', (table) => {
      table.timestamp('answered_at').notNullable().defaultTo(this.now())
    })
  }

  async down() {
    this.schema.alterTable('absence_statements', (table) => {
      table.dropColumn('answered_at')
    })
    this.schema.dropTable('absence_notices')
  }
}
