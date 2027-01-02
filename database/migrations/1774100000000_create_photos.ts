import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * One photo for each person. The school can use the one of a pupil until the family refuses.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('photos', (table) => {
      table.uuid('id').primary()
      table.uuid('person_id').notNullable().unique()
      table.foreign('person_id').references('id').inTable('people').onDelete('CASCADE')
      table.uuid('file_id').notNullable().unique().references('id').inTable('stored_files')
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
    })
    this.schema.alterTable('people', (table) => {
      table.boolean('is_photo_allowed').notNullable().defaultTo(true)
    })
  }

  async down() {
    this.schema.alterTable('people', (table) => {
      table.dropColumn('is_photo_allowed')
    })
    this.schema.dropTable('photos')
  }
}
