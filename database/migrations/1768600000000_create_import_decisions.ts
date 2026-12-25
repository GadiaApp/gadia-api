import { BaseSchema } from '@adonisjs/lucid/schema'

const oneOpen = (states: string) =>
  `create unique index imports_one_open on imports ((true)) where state in (${states})`

/**
 * The answers of the school to a preview, and what tells one preview from
 * another
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('imports', (table) => {
      table.string('fingerprint', 64).nullable()
      table.integer('open_doubts').notNullable().defaultTo(0)
      table.timestamp('applied_at').nullable()
    })
    this.schema.raw('drop index imports_one_open')
    this.schema.raw(oneOpen(`'draft', 'checking', 'ready', 'applying'`))

    this.schema.createTable('import_decisions', (table) => {
      table.uuid('import_id').notNullable().references('id').inTable('imports').onDelete('CASCADE')
      table.text('key').notNullable()
      table.string('choice', 200).notNullable()
      table.primary(['import_id', 'key'])
    })
  }

  async down() {
    this.schema.dropTable('import_decisions')
    this.schema.raw(`update imports set state = 'cancelled' where state = 'applying'`)
    this.schema.raw('drop index imports_one_open')
    this.schema.raw(oneOpen(`'draft', 'checking', 'ready'`))
    this.schema.alterTable('imports', (table) => {
      table.dropColumns('fingerprint', 'open_doubts', 'applied_at')
    })
  }
}
