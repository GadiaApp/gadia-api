import type { Knex } from 'knex'
import { BaseSchema } from '@adonisjs/lucid/schema'

function addIdentity(table: Knex.CreateTableBuilder) {
  table.uuid('id').primary()
  table.uuid('school_year_id').notNullable().references('id').inTable('school_years')
  table.uuid('level_id').notNullable().references('id').inTable('levels')
  table.timestamp('created_at').notNullable()
  table.timestamp('updated_at').notNullable()
}

/**
 * Subjects that the pupils choose for a year, how their groups can be made, and the groups that
 * are proposed until somebody applies them.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('pupil_choices', (table) => {
      addIdentity(table)
      table.uuid('pupil_id').notNullable().references('id').inTable('people').index()
      table.unique(['school_year_id', 'pupil_id'])
    })
    this.schema.createTable('pupil_choice_subjects', (table) => {
      table.uuid('pupil_choice_id').notNullable()
      table.foreign('pupil_choice_id').references('id').inTable('pupil_choices').onDelete('CASCADE')
      table.uuid('subject_id').notNullable().references('id').inTable('subjects').index()
      table.primary(['pupil_choice_id', 'subject_id'])
    })

    this.schema.createTable('elective_settings', (table) => {
      addIdentity(table)
      table.integer('blocks').notNullable().checkBetween([1, 6])
      table.integer('version').notNullable()
      table.unique(['school_year_id', 'level_id'])
    })
    this.schema.createTable('elective_offers', (table) => {
      table.uuid('id').primary()
      table.uuid('elective_setting_id').notNullable()
      table
        .foreign('elective_setting_id')
        .references('id')
        .inTable('elective_settings')
        .onDelete('CASCADE')
      table.uuid('subject_id').notNullable().references('id').inTable('subjects').index()
      table.integer('min_size').notNullable()
      table.integer('max_size').notNullable()
      table.integer('max_together').notNullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.unique(['elective_setting_id', 'subject_id'])
      table.check('1 <= min_size and min_size <= max_size and max_together >= 1')
    })

    this.schema.createTable('elective_plans', (table) => {
      addIdentity(table)
      table.uuid('author_id').notNullable().references('id').inTable('people').index()
      table.jsonb('content').notNullable()
      table.integer('version').notNullable()
      table.unique(['school_year_id', 'level_id'])
    })
  }

  async down() {
    for (const table of [
      'elective_plans',
      'elective_offers',
      'elective_settings',
      'pupil_choice_subjects',
      'pupil_choices',
    ])
      this.schema.dropTable(table)
  }
}
