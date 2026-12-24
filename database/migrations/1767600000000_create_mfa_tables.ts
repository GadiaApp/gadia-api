import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * The people who are already signed in keep their session: those who need a
 * second step then have to set it up.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('mfa_methods', (table) => {
      table.uuid('id').primary()
      table.uuid('account_id').notNullable()
      table.foreign('account_id').references('id').inTable('accounts').onDelete('CASCADE')
      table.string('kind').notNullable()
      table.string('secret').notNullable()
      table.integer('last_used_step').nullable()
      table.timestamp('confirmed_at').nullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.unique(['account_id', 'kind'])
    })

    this.schema.createTable('backup_codes', (table) => {
      table.uuid('account_id').notNullable()
      table.foreign('account_id').references('id').inTable('accounts').onDelete('CASCADE')
      table.string('code_hash', 64).notNullable()
      table.primary(['account_id', 'code_hash'])
    })

    this.schema.alterTable('sessions', (table) => {
      table.timestamp('verified_at').nullable()
      table.timestamp('proved_at').nullable()
    })
    this.defer(async (client) => {
      await client.rawQuery('update sessions set verified_at = created_at, proved_at = created_at')
    })
  }

  async down() {
    this.schema.alterTable('sessions', (table) => {
      table.dropColumn('proved_at')
      table.dropColumn('verified_at')
    })
    this.schema.dropTable('backup_codes')
    this.schema.dropTable('mfa_methods')
  }
}
