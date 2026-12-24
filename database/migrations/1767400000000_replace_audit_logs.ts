import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * The former log kept the address of every page, without the person: its rows
 * are not worth moving. The people have no foreign key: the logs must outlive
 * them.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('security_events', (table) => {
      table.uuid('id').primary()
      table.string('kind').notNullable()
      table.uuid('person_id').nullable()
      table.uuid('actor_id').nullable()
      table.string('address').nullable()
      table.string('user_agent').nullable()
      table.timestamp('created_at').notNullable().index()
    })

    this.schema.createTable('data_accesses', (table) => {
      table.uuid('id').primary()
      table.uuid('person_id').notNullable()
      table.uuid('lent_by').nullable()
      table.string('action').notNullable()
      table.string('target_kind').nullable()
      table.uuid('target_id').nullable()
      table.boolean('is_refused').notNullable()
      table.timestamp('created_at').notNullable().index()
    })

    this.schema.dropTable('audit_logs')
    this.defer(async (db) => {
      await db.from('queue_schedules').where('id', 'purge-audit-logs').delete()
    })
  }

  async down() {
    throw new Error('This migration cannot be undone: restore the backup made before the update.')
  }
}
