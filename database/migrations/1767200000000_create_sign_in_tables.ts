import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * None of these rows is worth keeping without its account, hence the cascades.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('sessions', (table) => {
      table.uuid('id').primary()
      table.uuid('account_id').notNullable().index()
      table.foreign('account_id').references('id').inTable('accounts').onDelete('CASCADE')
      table.string('token_hash', 64).notNullable().unique()
      table.boolean('is_shared').notNullable()
      table.string('user_agent').nullable()
      table.timestamp('last_seen_at').notNullable()
      table.timestamp('created_at').notNullable()
    })

    this.schema.createTable('activation_codes', (table) => {
      table.uuid('account_id').primary()
      table.foreign('account_id').references('id').inTable('accounts').onDelete('CASCADE')
      table.string('code_hash', 64).notNullable()
      table.timestamp('expires_at').notNullable()
      table.timestamp('created_at').notNullable()
    })

    this.schema.createTable('known_devices', (table) => {
      table.uuid('account_id').notNullable()
      table.foreign('account_id').references('id').inTable('accounts').onDelete('CASCADE')
      table.string('device_hash', 64).notNullable()
      table.timestamp('last_used_at').notNullable()
      table.primary(['account_id', 'device_hash'])
    })

    this.schema.createTable('login_attempts', (table) => {
      table.string('key', 64).primary()
      table.integer('count').notNullable()
      table.timestamp('started_at').notNullable()
      table.timestamp('blocked_until').nullable()
    })
  }

  async down() {
    this.schema.dropTable('login_attempts')
    this.schema.dropTable('known_devices')
    this.schema.dropTable('activation_codes')
    this.schema.dropTable('sessions')
  }
}
