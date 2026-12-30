import { BaseSchema } from '@adonisjs/lucid/schema'

const SPACES = ['pupil', 'guardian', 'teacher', 'supervisor', 'school_life', 'management', 'admin']

/**
 * The school chooses how each space is opened: with a Gadia account, with an
 * identity provider such as its portal, with both, or not at all. A Gadia account
 * opens a space without any row, as before.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('identity_providers', (table) => {
      table.uuid('id').primary()
      table.string('name', 60).notNullable()
      table.string('issuer', 300).notNullable().unique()
      table.string('client_id', 200).notNullable()
      table.text('client_secret').notNullable()
      table.timestamp('secret_saved_at').notNullable()
      table.boolean('is_active').notNullable().defaultTo(false)
      table.timestamp('last_checked_at').nullable()
      table.boolean('last_check_worked').nullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
    })

    this.schema.createTable('space_settings', (table) => {
      table.enum('role', SPACES).primary()
      table.boolean('is_gadia_allowed').notNullable()
      table.string('message', 500).nullable()
    })

    this.schema.createTable('space_providers', (table) => {
      table.enum('role', SPACES).notNullable()
      table.uuid('provider_id').notNullable()
      table
        .foreign('provider_id')
        .references('id')
        .inTable('identity_providers')
        .onDelete('CASCADE')
      table.primary(['role', 'provider_id'])
    })

    this.schema.createTable('external_identities', (table) => {
      table.uuid('id').primary()
      table.uuid('account_id').notNullable().index()
      table.foreign('account_id').references('id').inTable('accounts').onDelete('CASCADE')
      table.uuid('provider_id').notNullable()
      table
        .foreign('provider_id')
        .references('id')
        .inTable('identity_providers')
        .onDelete('CASCADE')
      table.string('subject', 255).notNullable()
      table.timestamp('last_used_at').nullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.unique(['provider_id', 'subject'])
    })

    this.schema.createTable('sign_in_requests', (table) => {
      table.string('state_hash', 64).primary()
      table.uuid('provider_id').notNullable()
      table
        .foreign('provider_id')
        .references('id')
        .inTable('identity_providers')
        .onDelete('CASCADE')
      table.string('browser_hash', 64).notNullable()
      table.string('return_to', 500).notNullable()
      table.timestamp('expires_at').notNullable().index()
    })

    this.schema.alterTable('sessions', (table) => {
      table.uuid('external_identity_id').nullable().index()
      table
        .foreign('external_identity_id')
        .references('id')
        .inTable('external_identities')
        .onDelete('CASCADE')
      table.string('provider_session_hash', 64).nullable().index()
    })
  }

  /**
   * The former code would take a session opened by a provider for one of a Gadia account.
   */
  async down() {
    this.schema.raw('delete from sessions where external_identity_id is not null')
    this.schema.alterTable('sessions', (table) => {
      table.dropColumn('provider_session_hash')
      table.dropColumn('external_identity_id')
    })
    this.schema.dropTable('sign_in_requests')
    this.schema.dropTable('external_identities')
    this.schema.dropTable('space_providers')
    this.schema.dropTable('space_settings')
    this.schema.dropTable('identity_providers')
  }
}
