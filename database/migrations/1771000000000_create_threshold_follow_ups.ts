import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * How the school counts the half-days that its pupils have missed, and the thresholds that
 * somebody has already looked after. The half-days themselves are never written.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('school_settings', (table) => {
      table.integer('half_day_cut').notNullable().defaultTo(780)
      table.integer('first_threshold').notNullable().defaultTo(4)
      table.integer('second_threshold').notNullable().defaultTo(10)
      table.boolean('counts_part_half_days').notNullable().defaultTo(false)
    })
    this.schema.createTable('threshold_follow_ups', (table) => {
      table.uuid('id').primary()
      table.uuid('pupil_id').notNullable().references('id').inTable('people')
      table.date('month').notNullable()
      table.integer('threshold').notNullable()
      table.uuid('author_id').notNullable().references('id').inTable('people').index()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.unique(['pupil_id', 'month', 'threshold'])
      table.check('threshold in (1, 2)')
    })
  }

  async down() {
    this.schema.dropTable('threshold_follow_ups')
    this.schema.alterTable('school_settings', (table) => {
      table.dropColumns('half_day_cut', 'first_threshold', 'second_threshold')
      table.dropColumn('counts_part_half_days')
    })
  }
}
