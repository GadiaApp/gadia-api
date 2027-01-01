import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * The scans of the sheets that came back, their pages, and the answer of each sheet. Every page that
 * was received has a row: none can be lost without a word.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('form_scans', (table) => {
      table.uuid('id').primary()
      table.uuid('form_id').notNullable().references('id').inTable('forms').onDelete('CASCADE')
      table.index('form_id')
      table.uuid('author_id').notNullable().references('id').inTable('people').index()
      table.uuid('file_id').nullable().references('id').inTable('stored_files').onDelete('SET NULL')
      table.string('name', 200).notNullable()
      table.string('state', 10).notNullable()
      table.string('problem', 20).nullable()
      table.integer('page_count').nullable()
      table.integer('pages_read').notNullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.check("state in ('reading', 'read', 'refused', 'failed')")
      table.check("(state = 'refused') = (problem is not null)")
    })
    this.schema.createTable('form_pages', (table) => {
      table.uuid('id').primary()
      table.uuid('scan_id').notNullable()
      table.foreign('scan_id').references('id').inTable('form_scans').onDelete('CASCADE')
      table.integer('position').notNullable()
      table.string('status', 10).notNullable()
      table.string('reason', 10).nullable()
      table.uuid('sheet_id').nullable().index()
      table.foreign('sheet_id').references('id').inTable('form_sheets').onDelete('CASCADE')
      table.jsonb('boxes').nullable()
      table.boolean('is_linked_by_hand').notNullable().defaultTo(false)
      table.boolean('is_signed').nullable()
      table.uuid('image_id').nullable()
      table.foreign('image_id').references('id').inTable('stored_files').onDelete('SET NULL')
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.unique(['scan_id', 'position'])
      table.check("status in ('blank', 'unknown', 'unreadable', 'read')")
      table.check("status <> 'read' or (sheet_id is not null and boxes is not null)")
    })
    this.schema.alterTable('form_sheets', (table) => {
      table.integer('version').notNullable().defaultTo(1)
      table.uuid('page_id').nullable()
      table.foreign('page_id').references('id').inTable('form_pages').onDelete('SET NULL')
      table.specificType('review', 'text[]').nullable()
      table.specificType('answer', 'uuid[]').nullable()
      table.uuid('decided_by').nullable().references('id').inTable('people').index()
      table.timestamp('decided_at').nullable()
    })
    this.schema.alterTable('forms', (table) => {
      table.timestamp('closed_at').nullable()
    })
  }

  async down() {
    this.schema.alterTable('forms', (table) => table.dropColumn('closed_at'))
    this.schema.alterTable('form_sheets', (table) => {
      table.dropColumns('version', 'page_id', 'review', 'answer', 'decided_by', 'decided_at')
    })
    this.schema.dropTable('form_pages')
    this.schema.dropTable('form_scans')
  }
}
