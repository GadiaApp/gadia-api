import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Who was there in each real lesson. A pupil without a line was not called: nobody is
 * present before somebody has finished the roll call.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('roll_calls', (table) => {
      table.uuid('id').primary()
      table
        .uuid('occurrence_id')
        .notNullable()
        .unique()
        .references('id')
        .inTable('occurrences')
        .onDelete('RESTRICT')
      table.uuid('finished_by').nullable().references('id').inTable('people')
      table.timestamp('finished_at').nullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.check('(finished_by is null) = (finished_at is null)')
    })

    this.schema.createTable('roll_call_submissions', (table) => {
      table.uuid('id').primary()
      table
        .uuid('roll_call_id')
        .notNullable()
        .references('id')
        .inTable('roll_calls')
        .onDelete('CASCADE')
        .index()
      table.uuid('author_id').notNullable().references('id').inTable('people')
      table.timestamp('device_time').notNullable()
      table.string('digest', 64).notNullable()
      table.jsonb('outcome').notNullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
    })

    this.schema.createTable('attendances', (table) => {
      table.uuid('id').primary()
      table
        .uuid('roll_call_id')
        .notNullable()
        .references('id')
        .inTable('roll_calls')
        .onDelete('CASCADE')
      table.uuid('pupil_id').notNullable().references('id').inTable('people').index()
      table.string('state', 20).notNullable()
      table.integer('late_minutes').nullable()
      table.string('exit_to', 20).nullable()
      table.integer('exit_minute').nullable()
      table.integer('return_minute').nullable()
      table.uuid('noted_by').notNullable().references('id').inTable('people')
      table.boolean('is_from_school').notNullable()
      table.integer('version').notNullable().defaultTo(1)
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.unique(['roll_call_id', 'pupil_id'])
      table.check("state in ('present', 'absent', 'late', 'exempted')")
      table.check("exit_to in ('school_life', 'infirmary', 'excluded')")
      table.check("(state = 'late') = (late_minutes is not null)")
      table.check('late_minutes > 0')
      table.check('(exit_to is null) = (exit_minute is null)')
      table.check("exit_minute is null or state <> 'absent'")
      table.check(
        'return_minute is null or (exit_minute is not null and return_minute >= exit_minute)'
      )
    })

    this.schema.createTable('attendance_changes', (table) => {
      table.uuid('id').primary()
      table
        .uuid('attendance_id')
        .notNullable()
        .references('id')
        .inTable('attendances')
        .onDelete('CASCADE')
        .index()
      table.uuid('author_id').notNullable().references('id').inTable('people')
      table.jsonb('before').nullable()
      table.jsonb('after').notNullable()
      table.boolean('is_applied').notNullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
    })
  }

  async down() {
    this.schema.dropTable('attendance_changes')
    this.schema.dropTable('attendances')
    this.schema.dropTable('roll_call_submissions')
    this.schema.dropTable('roll_calls')
  }
}
