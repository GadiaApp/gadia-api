import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * A training is a way to follow a level, such as the general one or a technological one in
 * Première. A level without any works as before. A class can mix several ones.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('trainings', (table) => {
      table.uuid('id').primary()
      table.uuid('level_id').notNullable().references('id').inTable('levels').onDelete('CASCADE')
      table.string('name').notNullable()
      table.boolean('has_electives').notNullable().defaultTo(false)
      table.boolean('is_default').notNullable().defaultTo(false)
      table.uuid('next_id').nullable().index()
      table.foreign('next_id').references('id').inTable('trainings').onDelete('SET NULL')
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.unique(['level_id', 'name'], { indexName: 'trainings_level_name_unique' })
      table.check('next_id is null or next_id <> id', [], 'trainings_next_other')
    })
    this.schema.raw(
      'create unique index trainings_one_default on trainings (level_id) where is_default'
    )

    this.schema.createTable('group_trainings', (table) => {
      table.uuid('group_id').notNullable().references('id').inTable('groups').onDelete('CASCADE')
      table.uuid('training_id').notNullable().references('id').inTable('trainings').index()
      table.primary(['group_id', 'training_id'])
    })

    this.schema.createTable('pupil_trainings', (table) => {
      table.uuid('id').primary()
      table.uuid('school_year_id').notNullable().references('id').inTable('school_years')
      table.uuid('pupil_id').notNullable().references('id').inTable('people').index()
      table.uuid('training_id').notNullable().references('id').inTable('trainings').index()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.unique(['school_year_id', 'pupil_id'])
    })
  }

  async down() {
    this.schema.dropTable('pupil_trainings')
    this.schema.dropTable('group_trainings')
    this.schema.dropTable('trainings')
  }
}
