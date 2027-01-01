import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Forms on paper, by which the pupils choose their subjects for a year. The answers and the places of
 * the boxes are copied at the first print: what is on paper no longer changes.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('forms', (table) => {
      table.uuid('id').primary()
      table.uuid('school_year_id').notNullable().references('id').inTable('school_years').index()
      table.uuid('level_id').notNullable().references('id').inTable('levels').index()
      table.uuid('author_id').notNullable().references('id').inTable('people').index()
      table.string('title', 100).notNullable()
      table.string('question', 200).notNullable()
      table.boolean('is_signed').notNullable()
      table.string('give_back_to', 100).nullable()
      table.date('give_back_on').nullable()
      table.integer('choice_count').nullable()
      table.jsonb('zones').nullable()
      table.timestamp('printed_at').nullable()
      table.integer('version').notNullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.check(
        '(printed_at is null) = (zones is null) and (printed_at is null) = (choice_count is null)'
      )
    })
    this.schema.createTable('form_options', (table) => {
      table.uuid('id').primary()
      table.uuid('form_id').notNullable().references('id').inTable('forms').onDelete('CASCADE')
      table.uuid('subject_id').notNullable().references('id').inTable('subjects').index()
      table.string('label').notNullable()
      table.integer('position').notNullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.unique(['form_id', 'subject_id'])
    })
    this.schema.createTable('form_sheets', (table) => {
      table.uuid('id').primary()
      table.uuid('form_id').notNullable().references('id').inTable('forms').onDelete('CASCADE')
      table.uuid('pupil_id').notNullable().references('id').inTable('people').index()
      table.string('number', 26).notNullable().unique()
      table.boolean('is_large').notNullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.unique(['form_id', 'pupil_id'])
    })
  }

  async down() {
    for (const table of ['form_sheets', 'form_options', 'forms']) this.schema.dropTable(table)
  }
}
