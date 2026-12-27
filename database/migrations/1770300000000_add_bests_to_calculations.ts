import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * When each better timetable came, for the person who waits.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('calculations', (table) => {
      table.jsonb('bests').notNullable().defaultTo('[]')
    })
  }

  async down() {
    this.schema.alterTable('calculations', (table) => {
      table.dropColumn('bests')
    })
  }
}
