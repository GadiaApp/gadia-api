import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * What the pupils ask for the next year, in two stages and in order, and what the school decides.
 * Gadia works out one result from them, in "pupil_trainings" and "pupil_choices". What these two
 * hold already becomes the first final request of each pupil.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('training_offers', (table) => {
      table.uuid('training_id').notNullable()
      table.foreign('training_id').references('id').inTable('trainings').onDelete('CASCADE')
      table.uuid('subject_id').notNullable().references('id').inTable('subjects').index()
      table.enum('kind', ['elective', 'option']).notNullable()
      table.primary(['training_id', 'subject_id'])
    })

    this.schema.createTable('orientation_requests', (table) => {
      table.uuid('id').primary()
      table.uuid('school_year_id').notNullable().references('id').inTable('school_years')
      table.uuid('pupil_id').notNullable().references('id').inTable('people').index()
      table.enum('stage', ['intention', 'final']).notNullable()
      table.integer('rank').notNullable().checkBetween([1, 10])
      table.uuid('level_id').notNullable().references('id').inTable('levels')
      table.uuid('training_id').nullable().references('id').inTable('trainings').index()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.unique(['school_year_id', 'pupil_id', 'stage', 'rank'])
    })

    this.schema.createTable('orientation_request_subjects', (table) => {
      table.uuid('orientation_request_id').notNullable()
      table
        .foreign('orientation_request_id')
        .references('id')
        .inTable('orientation_requests')
        .onDelete('CASCADE')
      table.uuid('subject_id').notNullable().references('id').inTable('subjects').index()
      table.primary(['orientation_request_id', 'subject_id'])
    })

    this.schema.createTable('orientation_decisions', (table) => {
      table.uuid('id').primary()
      table.uuid('school_year_id').notNullable().references('id').inTable('school_years')
      table.uuid('pupil_id').notNullable().references('id').inTable('people').index()
      table.uuid('training_id').notNullable().references('id').inTable('trainings').index()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.unique(['school_year_id', 'pupil_id'])
    })

    this.schema.raw(`
      insert into orientation_requests
        (id, school_year_id, pupil_id, stage, rank, level_id, training_id, created_at, updated_at)
      select gen_random_uuid(), school_year_id, pupil_id, 'final', 1,
        coalesce(t.level_id, c.level_id), pt.training_id, now(), now()
      from pupil_choices c
      full join pupil_trainings pt using (school_year_id, pupil_id)
      left join trainings t on t.id = pt.training_id`)
    this.schema.raw(`
      insert into orientation_request_subjects (orientation_request_id, subject_id)
      select r.id, s.subject_id
      from pupil_choice_subjects s
      join pupil_choices c on c.id = s.pupil_choice_id
      join orientation_requests r
        on r.school_year_id = c.school_year_id and r.pupil_id = c.pupil_id`)
  }

  async down() {
    this.schema.dropTable('orientation_decisions')
    this.schema.dropTable('orientation_request_subjects')
    this.schema.dropTable('orientation_requests')
    this.schema.dropTable('training_offers')
  }
}
