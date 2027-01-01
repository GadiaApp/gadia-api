import type { Knex } from 'knex'
import { BaseSchema } from '@adonisjs/lucid/schema'

function addIdentity(table: Knex.CreateTableBuilder) {
  table.uuid('id').primary()
  table.uuid('school_year_id').notNullable().references('id').inTable('school_years')
  table.uuid('level_id').notNullable().references('id').inTable('levels')
  table.jsonb('content').notNullable()
  table.integer('version').notNullable()
  table.timestamp('created_at').notNullable()
  table.timestamp('updated_at').notNullable()
  table.unique(['school_year_id', 'level_id'])
}

/**
 * How the pupils of a level are shared out between its classes, and the classes that are proposed
 * until somebody applies them.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('class_plans', (table) => {
      addIdentity(table)
      table.uuid('author_id').notNullable().references('id').inTable('people').index()
    })
    this.schema.createTable('class_settings', (table) => addIdentity(table))
  }

  async down() {
    this.schema.dropTable('class_settings')
    this.schema.dropTable('class_plans')
  }
}
