import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Options and languages of a pupil for a year, once somebody has changed them. Until then, they
 * are those of the former year, and nothing is written.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('pupil_options', (table) => {
      table.uuid('id').primary()
      table.uuid('school_year_id').notNullable().references('id').inTable('school_years')
      table.uuid('pupil_id').notNullable().references('id').inTable('people').index()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.unique(['school_year_id', 'pupil_id'])
    })
    this.schema.createTable('pupil_option_subjects', (table) => {
      table.uuid('pupil_option_id').notNullable()
      table.foreign('pupil_option_id').references('id').inTable('pupil_options').onDelete('CASCADE')
      table.uuid('subject_id').notNullable().references('id').inTable('subjects').index()
      table.primary(['pupil_option_id', 'subject_id'])
    })
  }

  async down() {
    this.schema.dropTable('pupil_option_subjects')
    this.schema.dropTable('pupil_options')
  }
}
