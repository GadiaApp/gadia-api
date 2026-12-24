import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * The extension "unaccent" comes with PostgreSQL: it lets a search ignore the
 * accents.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.raw('create extension if not exists unaccent')
    this.schema.alterTable('security_events', (table) => {
      table.string('detail').nullable()
      table.index(['person_id', 'created_at'])
      table.index(['actor_id', 'created_at'])
    })
    this.schema.alterTable('data_accesses', (table) => {
      table.boolean('is_change').notNullable().defaultTo(false)
      table.index(['person_id', 'created_at'])
      table.index(['target_id', 'created_at'])
    })
  }

  async down() {
    this.schema.alterTable('data_accesses', (table) => {
      table.dropIndex(['target_id', 'created_at'])
      table.dropIndex(['person_id', 'created_at'])
      table.dropColumn('is_change')
    })
    this.schema.alterTable('security_events', (table) => {
      table.dropIndex(['actor_id', 'created_at'])
      table.dropIndex(['person_id', 'created_at'])
      table.dropColumn('detail')
    })
  }
}
