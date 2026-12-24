import { BaseSchema } from '@adonisjs/lucid/schema'

export default class extends BaseSchema {
  async up() {
    this.schema.createTable('right_settings', (table) => {
      table.string('key').primary()
      table.boolean('is_enabled').notNullable()
      table.timestamp('updated_at').notNullable()
    })

    this.schema.createTable('delegations', (table) => {
      table.uuid('id').primary()
      table.uuid('lender_id').notNullable().references('id').inTable('people')
      table.uuid('borrower_id').notNullable().references('id').inTable('people').index()
      table.date('starts_on').notNullable()
      table.date('ends_on').notNullable()
      table.timestamp('revoked_at').nullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.check('ends_on >= starts_on')
      table.check('lender_id <> borrower_id')
    })

    this.schema.createTable('delegation_actions', (table) => {
      table.uuid('delegation_id').notNullable()
      table.foreign('delegation_id').references('id').inTable('delegations').onDelete('CASCADE')
      table.string('action').notNullable()
      table.primary(['delegation_id', 'action'])
    })
  }

  async down() {
    this.schema.dropTable('delegation_actions')
    this.schema.dropTable('delegations')
    this.schema.dropTable('right_settings')
  }
}
