import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Whose week a calculation must not make worse, when it improves a timetable.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('calculations', (table) => {
      table.jsonb('protects').notNullable().defaultTo('[]')
    })
  }

  async down() {
    this.schema.alterTable('calculations', (table) => table.dropColumn('protects'))
  }
}
