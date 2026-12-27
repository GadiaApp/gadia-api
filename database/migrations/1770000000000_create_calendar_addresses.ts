import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Secret addresses that give a timetable to the calendar of a person. Only the
 * fingerprint of each address is kept.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('calendar_addresses', (table) => {
      table.uuid('id').primary()
      table.uuid('account_id').notNullable()
      table.foreign('account_id').references('id').inTable('accounts').onDelete('CASCADE')
      table.enum('kind', ['teacher', 'pupil']).notNullable()
      table.uuid('person_id').notNullable().index()
      table.foreign('person_id').references('id').inTable('people').onDelete('CASCADE')
      table.string('token_hash', 64).notNullable().unique()
      table.timestamp('last_read_at').nullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.unique(['account_id', 'kind', 'person_id'])
    })
  }

  async down() {
    this.schema.dropTable('calendar_addresses')
  }
}
