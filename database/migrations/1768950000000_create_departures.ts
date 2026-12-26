import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Pupils who leave the school, with what their departure ended or deleted: a
 * mistake can then be corrected without losing a date.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('departures', (table) => {
      table.uuid('id').primary()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.uuid('pupil_id').notNullable().unique().references('id').inTable('people')
      table.date('last_day').notNullable()
      table.jsonb('former_links').notNullable()
    })
  }

  async down() {
    this.schema.dropTable('departures')
  }
}
