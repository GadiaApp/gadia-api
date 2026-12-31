import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * How a network draws its lines. Empty until its timetable is read again.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('transit_departures', (table) => {
      table.string('mode').notNullable().defaultTo('other')
      table.string('color', 7).nullable()
      table.string('text_color', 7).nullable()
    })
  }

  async down() {
    this.schema.alterTable('transit_departures', (table) => {
      table.dropColumns('mode', 'color', 'text_color')
    })
  }
}
