import { BaseSchema } from '@adonisjs/lucid/schema'

const oneOpen = (states: string) =>
  `create unique index imports_one_open on imports ((true)) where state in (${states})`

/**
 * The preview of an import, and what is remembered of the former ones: the
 * numbers of people in the files, and a digest of each value.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('imports', (table) => {
      table.uuid('checker_id').nullable().references('id').inTable('people')
      table.string('failure', 30).nullable()
      table.jsonb('counts').nullable()
    })
    this.schema.raw('drop index imports_one_open')
    this.schema.raw(oneOpen(`'draft', 'checking', 'ready'`))

    this.schema.createTable('import_items', (table) => {
      table.uuid('id').primary()
      table.uuid('import_id').notNullable().references('id').inTable('imports').onDelete('CASCADE')
      table.integer('position').notNullable()
      table.text('key').notNullable()
      table.string('subject', 20).notNullable()
      table.string('action', 20).notNullable()
      table.string('reason', 40).nullable()
      table.uuid('file_id').nullable()
      table.integer('line').nullable()
      table.text('ref').nullable()
      table.text('label').notNullable()
      table.jsonb('values').notNullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.unique(['import_id', 'position'])
      table.index(['import_id', 'action', 'position'])
    })
    this.schema.createTable('person_origins', (table) => {
      table
        .uuid('person_id')
        .notNullable()
        .references('id')
        .inTable('people')
        .onDelete('CASCADE')
        .index()
      table.string('system', 30).notNullable()
      table.string('value', 100).notNullable()
      table.primary(['system', 'value'])
    })
    this.schema.createTable('imported_values', (table) => {
      table.uuid('row_id').notNullable()
      table.string('field', 60).notNullable()
      table.string('digest', 64).notNullable()
      table.primary(['row_id', 'field'])
    })
  }

  async down() {
    this.schema.dropTable('imported_values')
    this.schema.dropTable('person_origins')
    this.schema.dropTable('import_items')
    this.schema.raw(`update imports set state = 'cancelled' where state in ('checking', 'ready')`)
    this.schema.raw('drop index imports_one_open')
    this.schema.raw(oneOpen(`'draft'`))
    this.schema.alterTable('imports', (table) => {
      table.dropColumns('checker_id', 'failure', 'counts')
    })
  }
}
