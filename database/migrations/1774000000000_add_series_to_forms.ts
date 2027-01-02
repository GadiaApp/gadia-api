import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * An answer of a form can also be a technological series, that a pupil ticks alone: it has no
 * electives.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('form_options', (table) => {
      table.uuid('training_id').nullable().references('id').inTable('trainings').index()
      table.setNullable('subject_id')
      table.unique(['form_id', 'training_id'])
      table.check(
        '(subject_id is null) <> (training_id is null)',
        [],
        'form_options_subject_or_training'
      )
    })
  }

  async down() {
    this.defer(async (client) => {
      await client.from('form_options').whereNull('subject_id').delete()
    })
    this.schema.alterTable('form_options', (table) => {
      table.dropChecks('form_options_subject_or_training')
      table.dropColumn('training_id')
      table.dropNullable('subject_id')
    })
  }
}
