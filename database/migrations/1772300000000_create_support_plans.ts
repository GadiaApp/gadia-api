import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * What the school adapts for a pupil. There is no place for a reason: it would be about health.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('support_plans', (table) => {
      table.uuid('id').primary()
      table.uuid('pupil_id').notNullable().references('id').inTable('people').index()
      table.uuid('author_id').notNullable().references('id').inTable('people').index()
      table.string('type', 10).notNullable()
      table.date('starts_on').notNullable()
      table.date('ends_on').notNullable()
      table.date('agreed_on').nullable()
      table.jsonb('adjustments').notNullable()
      table.integer('version').notNullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.check("type in ('ppre', 'pap', 'pps', 'pai')")
      table.check('starts_on <= ends_on')
    })
  }

  async down() {
    this.schema.dropTable('support_plans')
  }
}
