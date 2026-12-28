import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * What a guardian says about an absence, before or after it. It is about a period and not about
 * an absence: the roll calls can come later, and change its hours. The other guardian never
 * reads it.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('absence_statements', (table) => {
      table.uuid('id').primary()
      table.uuid('pupil_id').notNullable().references('id').inTable('people')
      table.uuid('author_id').notNullable().references('id').inTable('people').index()
      table.date('starts_on').notNullable()
      table.integer('start_minute').notNullable()
      table.date('ends_on').notNullable()
      table.integer('end_minute').notNullable()
      table
        .uuid('reason_id')
        .nullable()
        .references('id')
        .inTable('absence_reasons')
        .onDelete('RESTRICT')
        .index()
      table.text('text').nullable()
      table.uuid('file_id').nullable().references('id').inTable('stored_files').onDelete('RESTRICT')
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.index(['pupil_id', 'ends_on'])
      table.check('start_minute between 0 and 1439 and end_minute between 1 and 1440')
      table.check('(starts_on, start_minute) < (ends_on, end_minute)')
      table.check('reason_id is not null or text is not null')
    })
    this.schema.alterTable('absences', (table) => {
      table.text('family_message').nullable()
      table.timestamp('asked_at').nullable()
    })
  }

  async down() {
    this.schema.alterTable('absences', (table) => {
      table.dropColumn('family_message')
      table.dropColumn('asked_at')
    })
    this.schema.dropTable('absence_statements')
  }
}
