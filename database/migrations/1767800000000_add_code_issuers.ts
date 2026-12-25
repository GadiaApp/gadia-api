import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Keeps the rights behind each activation code: who gave it, whether they used a
 * right of their own, thanks to which loans, and the roles that gave all this. A code made from the server has no
 * issuer. The former codes do not tell theirs, so they stop.
 */
export default class extends BaseSchema {
  protected tableName = 'activation_codes'

  async up() {
    this.defer(async (db) => {
      await db.from(this.tableName).delete()
    })
    this.schema.alterTable(this.tableName, (table) => {
      table.uuid('issued_by').nullable()
      table.foreign('issued_by').references('id').inTable('people').onDelete('CASCADE')
      table.boolean('uses_own_right').notNullable().defaultTo(false)
      table.specificType('role_ids', 'uuid[]').notNullable().defaultTo('{}')
      table.specificType('delegation_ids', 'uuid[]').notNullable().defaultTo('{}')
    })
  }

  async down() {
    this.schema.alterTable(this.tableName, (table) => {
      table.dropColumn('delegation_ids')
      table.dropColumn('role_ids')
      table.dropColumn('uses_own_right')
      table.dropColumn('issued_by')
    })
  }
}
