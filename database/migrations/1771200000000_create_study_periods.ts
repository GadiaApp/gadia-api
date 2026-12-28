import type { Knex } from 'knex'
import { BaseSchema } from '@adonisjs/lucid/schema'

function addIdentity(table: Knex.CreateTableBuilder) {
  table.uuid('id').primary()
  table.timestamp('created_at').notNullable()
  table.timestamp('updated_at').notNullable()
}

/**
 * When the pupils can go out, and who was there while they had no lesson
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('leave_rules', (table) => {
      addIdentity(table)
      table.uuid('pupil_id').notNullable().references('id').inTable('people')
      table.string('regime', 20).nullable()
      table.string('permission', 20).nullable()
      table.date('starts_on').notNullable()
      table.date('ends_on').nullable()
      table.uuid('author_id').notNullable().references('id').inTable('people').index()
      table.check("regime in ('external', 'half_board', 'boarder')")
      table.check("permission in ('never', 'usual', 'actual')")
      table.check('starts_on <= ends_on')
    })
    this.schema.raw(
      `alter table leave_rules add constraint leave_rules_overlap
      exclude using gist (pupil_id with =, daterange(starts_on, ends_on, '[]') with &&)`
    )

    this.schema.createTable('study_calls', (table) => {
      addIdentity(table)
      table.date('held_on').notNullable()
      table.integer('start_minute').notNullable()
      table.integer('end_minute').notNullable()
      table.string('place', 20).notNullable()
      table.integer('version').notNullable()
      table.uuid('author_id').notNullable().references('id').inTable('people').index()
      table.unique(['held_on', 'start_minute', 'end_minute', 'place'])
      table.check("place in ('study', 'library')")
      table.check('start_minute >= 0 and end_minute > start_minute and end_minute <= 1440')
    })

    this.schema.createTable('study_attendances', (table) => {
      addIdentity(table)
      table
        .uuid('study_call_id')
        .notNullable()
        .references('id')
        .inTable('study_calls')
        .onDelete('CASCADE')
      table.uuid('pupil_id').notNullable().references('id').inTable('people').index()
      table.boolean('is_present').notNullable()
      table.uuid('noted_by').notNullable().references('id').inTable('people').index()
      table.unique(['study_call_id', 'pupil_id'])
    })
  }

  async down() {
    this.schema.dropTable('study_attendances')
    this.schema.dropTable('study_calls')
    this.schema.dropTable('leave_rules')
  }
}
