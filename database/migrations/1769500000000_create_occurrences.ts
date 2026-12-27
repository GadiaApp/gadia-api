import type { Knex } from 'knex'
import { BaseSchema } from '@adonisjs/lucid/schema'

function addIdentity(table: Knex.CreateTableBuilder) {
  table.uuid('id').primary()
  table.timestamp('created_at').notNullable()
  table.timestamp('updated_at').notNullable()
}

/**
 * The lessons that really take place, one row each, and the conflicts that
 * somebody has accepted. A lesson remembers the first one that it was copied
 * from: this is how a change made by hand outlives a new version.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('lessons', (table) => table.uuid('origin_id').nullable())
    this.schema.raw('update lessons set origin_id = id')
    this.schema.alterTable('lessons', (table) => {
      table.dropNullable('origin_id')
      table.unique(['timetable_id', 'origin_id'])
    })
    this.schema.alterTable('timetables', (table) => {
      table.uuid('published_by').nullable().references('id').inTable('people')
      table.timestamp('published_at').nullable()
    })
    this.createAgreements()
    this.createOccurrences()
    this.createOccurrenceLinks()
  }

  async down() {
    this.schema.dropTable('occurrence_rooms')
    this.schema.dropTable('occurrence_groups')
    this.schema.dropTable('occurrence_teachers')
    this.schema.dropTable('occurrences')
    this.schema.dropTable('conflict_agreements')
    this.schema.alterTable('timetables', (table) =>
      table.dropColumns('published_by', 'published_at')
    )
    this.schema.alterTable('lessons', (table) => table.dropColumn('origin_id'))
  }

  private createAgreements() {
    this.schema.createTable('conflict_agreements', (table) => {
      addIdentity(table)
      table.uuid('timetable_id').notNullable().index()
      table.string('code').notNullable()
      table.uuid('target_id').nullable()
      table.uuid('lesson_id').notNullable().index()
      table.uuid('other_lesson_id').notNullable().index()
      table.uuid('accepted_by').notNullable().references('id').inTable('people')
      table.timestamp('accepted_at').notNullable()
      for (const column of ['lesson_id', 'other_lesson_id']) {
        table
          .foreign([column, 'timetable_id'])
          .references(['id', 'timetable_id'])
          .inTable('lessons')
          .onDelete('CASCADE')
      }
      table.check('lesson_id < other_lesson_id')
      table.check("code in ('teacher_busy', 'pupils_busy', 'room_busy')")
    })
    this.schema.raw(
      `create unique index conflict_agreements_once on conflict_agreements
       (code, target_id, lesson_id, other_lesson_id) nulls not distinct`
    )
  }

  /**
   * "planned_on" and the planned hours are those of the typical week. The others
   * tell when the lesson takes place, once somebody has moved it.
   */
  private createOccurrences() {
    this.schema.createTable('occurrences', (table) => {
      addIdentity(table)
      table.uuid('school_year_id').notNullable()
      table.uuid('timetable_id').notNullable().index()
      table.uuid('lesson_id').notNullable().index()
      table.uuid('origin_id').notNullable()
      table.uuid('course_id').notNullable().index()
      table.uuid('subject_id').notNullable().references('id').inTable('subjects').index()
      table.integer('counted_minutes').notNullable()
      table.date('planned_on').notNullable()
      table.integer('planned_start_minute').notNullable()
      table.integer('planned_end_minute').notNullable()
      table.date('held_on').notNullable()
      table.integer('start_minute').notNullable()
      table.integer('end_minute').notNullable()
      table.boolean('is_cancelled').notNullable().defaultTo(false)
      table.boolean('is_moved').notNullable().defaultTo(false)
      table.boolean('has_own_teachers').notNullable().defaultTo(false)
      table.boolean('has_own_groups').notNullable().defaultTo(false)
      table.boolean('has_own_rooms').notNullable().defaultTo(false)
      table.uuid('changed_by').nullable().references('id').inTable('people')
      table.unique(['origin_id', 'planned_on'])
      table.unique(['id', 'school_year_id'])
      table.index(['school_year_id', 'held_on'])
      table
        .foreign(['lesson_id', 'timetable_id'])
        .references(['id', 'timetable_id'])
        .inTable('lessons')
      table
        .foreign(['course_id', 'school_year_id'])
        .references(['id', 'school_year_id'])
        .inTable('courses')
      table.check('counted_minutes > 0')
      table.check('start_minute >= 0 and end_minute > start_minute and end_minute <= 1440')
      table.check(
        `is_moved or (held_on, start_minute, end_minute)
         = (planned_on, planned_start_minute, planned_end_minute)`
      )
    })
  }

  private createOccurrenceLinks() {
    this.schema.createTable('occurrence_teachers', (table) => {
      table.uuid('occurrence_id').notNullable()
      table.uuid('teacher_id').notNullable().references('id').inTable('people').index()
      table.primary(['occurrence_id', 'teacher_id'])
      table.foreign('occurrence_id').references('id').inTable('occurrences').onDelete('CASCADE')
    })
    this.schema.createTable('occurrence_groups', (table) => {
      table.uuid('occurrence_id').notNullable()
      table.uuid('group_id').notNullable().index()
      table.uuid('school_year_id').notNullable()
      table.primary(['occurrence_id', 'group_id'])
      table
        .foreign(['occurrence_id', 'school_year_id'])
        .references(['id', 'school_year_id'])
        .inTable('occurrences')
        .onDelete('CASCADE')
      table
        .foreign(['group_id', 'school_year_id'])
        .references(['id', 'school_year_id'])
        .inTable('groups')
    })
    this.schema.createTable('occurrence_rooms', (table) => {
      table.uuid('occurrence_id').notNullable()
      table.uuid('room_id').notNullable().references('id').inTable('rooms').index()
      table.primary(['occurrence_id', 'room_id'])
      table.foreign('occurrence_id').references('id').inTable('occurrences').onDelete('CASCADE')
    })
  }
}
