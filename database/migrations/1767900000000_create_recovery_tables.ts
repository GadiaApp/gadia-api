import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * An address being verified, the links to choose another password, and the
 * sign-ins that wait for a code. The code sent by mail is missing until the
 * worker sends it.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('email_checks', (table) => {
      table.uuid('id').primary()
      table.uuid('account_id').notNullable().unique()
      table.foreign('account_id').references('id').inTable('accounts').onDelete('CASCADE')
      table.string('address').notNullable()
      table.string('code_hash', 64).nullable()
      table.integer('attempts').notNullable().defaultTo(0)
      table.timestamp('expires_at').notNullable()
      table.timestamp('created_at').notNullable()
    })

    this.schema.createTable('password_resets', (table) => {
      table.string('token_hash', 64).primary()
      table.uuid('account_id').notNullable().index()
      table.foreign('account_id').references('id').inTable('accounts').onDelete('CASCADE')
      table.timestamp('expires_at').notNullable()
      table.timestamp('created_at').notNullable()
    })

    this.schema.createTable('unfinished_sign_ins', (table) => {
      table.uuid('session_id').primary()
      table.uuid('account_id').notNullable()
      table.foreign('account_id').references('id').inTable('accounts').onDelete('CASCADE')
      table.boolean('is_own_browser').notNullable()
      table.string('address').nullable()
      table.string('user_agent').nullable()
      table.timestamp('created_at').notNullable()
    })
  }

  async down() {
    this.schema.dropTable('unfinished_sign_ins')
    this.schema.dropTable('password_resets')
    this.schema.dropTable('email_checks')
  }
}
