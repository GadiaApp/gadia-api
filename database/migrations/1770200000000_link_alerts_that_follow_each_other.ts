import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * An alert can take the place of another one without an end in between. All of them share the
 * identifier of the first one.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('alerts', (table) => table.uuid('first_id').nullable())
    this.schema.raw('update alerts set first_id = id')
    this.schema.alterTable('alerts', (table) => {
      table.dropNullable('first_id')
      table.foreign('first_id').references('id').inTable('alerts')
      table.index('first_id')
    })
  }

  async down() {
    this.schema.alterTable('alerts', (table) => table.dropColumn('first_id'))
  }
}
