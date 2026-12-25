import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Keeps who gave each activation code, and thanks to which loan. Both are empty
 * for a code made from the server.
 */
export default class extends BaseSchema {
  protected tableName = 'activation_codes'

  async up() {
    this.schema.alterTable(this.tableName, (table) => {
      table.uuid('issued_by').nullable()
      table.foreign('issued_by').references('id').inTable('people').onDelete('CASCADE')
      table.uuid('delegation_id').nullable()
      table.foreign('delegation_id').references('id').inTable('delegations').onDelete('CASCADE')
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn('delegation_id')
      table.dropColumn('issued_by')
    })
  }
}
