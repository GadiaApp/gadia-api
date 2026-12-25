import { BaseSchema } from '@adonisjs/lucid/schema'

const OPEN_STATES = `('draft')`
const ONE_OPEN = `
  create unique index imports_one_open on imports ((true)) where state in ${OPEN_STATES}
`

/**
 * An import stays as a line of history. Its files hold personal data, and are
 * erased as soon as it ends.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('imports', (table) => {
      table.uuid('id').primary()
      table
        .uuid('school_year_id')
        .notNullable()
        .references('id')
        .inTable('school_years')
        .onDelete('CASCADE')
        .index()
      table.uuid('author_id').notNullable().references('id').inTable('people').index()
      table.string('source', 20).notNullable()
      table.string('state', 20).notNullable()
      table.timestamp('expires_at').notNullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
    })
    this.schema.raw(ONE_OPEN)
    this.schema.createTable('import_files', (table) => {
      table.uuid('id').primary()
      table
        .uuid('import_id')
        .notNullable()
        .references('id')
        .inTable('imports')
        .onDelete('CASCADE')
        .index()
      table.string('name').notNullable()
      table.string('kind', 20).notNullable()
      table.binary('content').notNullable()
      table.integer('row_count').notNullable()
      table.jsonb('headers').notNullable()
      table.jsonb('examples').notNullable()
      table.jsonb('columns').notNullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
    })
    this.schema.createTable('import_columns', (table) => {
      table.string('header_key', 64).primary()
      table.string('field', 50).nullable()
    })
  }

  async down() {
    this.schema.dropTable('import_columns')
    this.schema.dropTable('import_files')
    this.schema.dropTable('imports')
  }
}
