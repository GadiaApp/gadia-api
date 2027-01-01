import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Subjects that the pupils of the school can choose as an elective, and those that are taught as a
 * part of another one. Those already chosen or offered are marked at once.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('subjects', (table) => {
      table.boolean('is_elective').notNullable().defaultTo(false)
      table.uuid('whole_id').nullable().index()
      table.foreign('whole_id').references('id').inTable('subjects').onDelete('SET NULL')
      table.check(
        'not is_elective or whole_id is null or whole_id = id',
        [],
        'subjects_elective_whole'
      )
    })
    this.schema.raw(`
      update subjects set is_elective = true
      where id in (
        select subject_id from pupil_choice_subjects
        union
        select subject_id from elective_offers
      )`)
  }

  async down() {
    this.schema.alterTable('subjects', (table) => table.dropColumns('is_elective', 'whole_id'))
  }
}
