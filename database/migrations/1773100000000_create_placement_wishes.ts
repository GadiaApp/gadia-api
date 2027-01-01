import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Two pupils whom the school wants apart or together in the classes of a year. The pair is kept
 * in one order, so that it exists only once.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('placement_wishes', (table) => {
      table.uuid('id').primary()
      table.uuid('school_year_id').notNullable().references('id').inTable('school_years')
      table.uuid('first_pupil_id').notNullable().references('id').inTable('people').index()
      table.uuid('second_pupil_id').notNullable().references('id').inTable('people').index()
      table.string('kind', 20).notNullable().checkIn(['never', 'apart', 'together'])
      table.binary('sealed_reason').nullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.check('first_pupil_id < second_pupil_id')
      table.unique(['school_year_id', 'first_pupil_id', 'second_pupil_id'], {
        indexName: 'placement_wishes_pair_unique',
      })
    })
  }

  async down() {
    this.schema.dropTable('placement_wishes')
  }
}
