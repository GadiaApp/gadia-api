import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Who was warned of an absence, by whom and when. A mail is only planned here: the job that
 * sends it checks everything again.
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
        .onDelete('CASCADE')
        .index()
      table.uuid('recipient_id').notNullable().references('id').inTable('people').index()
      table.uuid('sender_id').notNullable().references('id').inTable('people')
      table.boolean('is_mailed').notNullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
    })
  }

  async down() {
    this.schema.dropTable('absence_notices')
  }
}
