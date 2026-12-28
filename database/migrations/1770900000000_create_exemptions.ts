import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * A pupil who does not take part in a subject for some time. Nothing says why: it is about health
 * most of the time, and nobody needs it to call a lesson.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('exemptions', (table) => {
      table.uuid('id').primary()
      table.uuid('pupil_id').notNullable().references('id').inTable('people')
      table.uuid('subject_id').notNullable().references('id').inTable('subjects').index()
      table.date('starts_on').notNullable()
      table.date('ends_on').notNullable()
      table.boolean('must_attend').notNullable()
      table.uuid('author_id').notNullable().references('id').inTable('people').index()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.check('starts_on <= ends_on')
    })
    this.schema.raw(
      `alter table exemptions add constraint exemptions_overlap
      exclude using gist (pupil_id with =, subject_id with =,
        daterange(starts_on, ends_on, '[]') with &&)`
    )
  }

  async down() {
    this.schema.dropTable('exemptions')
  }
}
