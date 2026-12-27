import type { Knex } from 'knex'
import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * A period of the school, in its own time: it can start and end during a day.
 */
function addPeriod(table: Knex.CreateTableBuilder) {
  table.uuid('id').primary()
  table.date('starts_on').notNullable()
  table.integer('start_minute').notNullable()
  table.date('ends_on').notNullable()
  table.integer('end_minute').notNullable()
  table.uuid('declared_by').notNullable().references('id').inTable('people')
  table.timestamp('created_at').notNullable()
  table.timestamp('updated_at').notNullable()
  table.check('(starts_on, start_minute) < (ends_on, end_minute)')
  table.check('start_minute between 0 and 1440 and end_minute between 0 and 1440')
}

/**
 * What happens on a day: absent teachers, classes that are out, and what the
 * families still see of a lesson that was changed in the evening.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('teacher_absences', (table) => {
      addPeriod(table)
      table.uuid('teacher_id').notNullable().references('id').inTable('people').index()
      table.binary('sealed_reason').nullable()
    })
    this.schema.createTable('group_absences', (table) => {
      addPeriod(table)
      table.uuid('school_year_id').notNullable()
      table.uuid('group_id').notNullable().index()
      table.timestamp('shown_at').nullable()
      table.timestamp('seen_until').nullable()
      table
        .foreign(['group_id', 'school_year_id'])
        .references(['id', 'school_year_id'])
        .inTable('groups')
        .onDelete('CASCADE')
    })
    this.schema.alterTable('occurrences', (table) => {
      table.integer('version').notNullable().defaultTo(1)
      table.timestamp('changed_at').nullable()
      table.timestamp('shown_at').nullable()
      table
        .uuid('group_absence_id')
        .nullable()
        .references('id')
        .inTable('group_absences')
        .onDelete('SET NULL')
        .index()
    })
    this.schema.createTable('occurrence_replaced_teachers', (table) => {
      table.uuid('occurrence_id').notNullable()
      table.uuid('teacher_id').notNullable().references('id').inTable('people').index()
      table.primary(['occurrence_id', 'teacher_id'])
      table.foreign('occurrence_id').references('id').inTable('occurrences').onDelete('CASCADE')
    })
    this.schema.alterTable('closed_periods', (table) => table.timestamp('shown_at').nullable())
    this.createFormer()
  }

  async down() {
    this.schema.dropTable('former_occurrences')
    this.schema.alterTable('closed_periods', (table) => table.dropColumn('shown_at'))
    this.schema.dropTable('occurrence_replaced_teachers')
    this.schema.alterTable('occurrences', (table) =>
      table.dropColumns('version', 'changed_at', 'shown_at', 'group_absence_id')
    )
    this.schema.dropTable('group_absences')
    this.schema.dropTable('teacher_absences')
  }

  /**
   * It outlives its lesson, which a new version of the timetable can remove: it
   * refers to nothing.
   */
  private createFormer() {
    this.schema.createTable('former_occurrences', (table) => {
      table.uuid('occurrence_id').primary()
      table.uuid('school_year_id').notNullable()
      table.uuid('subject_id').notNullable()
      table.date('planned_on').notNullable()
      table.integer('planned_start_minute').notNullable()
      table.integer('planned_end_minute').notNullable()
      table.date('held_on').notNullable().index()
      table.integer('start_minute').notNullable()
      table.integer('end_minute').notNullable()
      table.boolean('is_cancelled').notNullable()
      table.boolean('is_moved').notNullable()
      table.boolean('has_own_teachers').notNullable()
      table.boolean('has_own_rooms').notNullable()
      table.specificType('teacher_ids', 'uuid[]').notNullable()
      table.specificType('replaced_teacher_ids', 'uuid[]').notNullable()
      table.specificType('group_ids', 'uuid[]').notNullable()
      table.specificType('room_ids', 'uuid[]').notNullable()
      table.timestamp('shown_at').notNullable().index()
    })
  }
}
