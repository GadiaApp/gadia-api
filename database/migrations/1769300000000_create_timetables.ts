import type { Knex } from 'knex'
import { BaseSchema } from '@adonisjs/lucid/schema'

const TABLES = [
  'day_slots',
  'week_kinds',
  'timetables',
  'lessons',
  'lesson_teachers',
  'lesson_groups',
  'lesson_rooms',
]

function addIdentity(table: Knex.CreateTableBuilder) {
  table.uuid('id').primary()
  table.timestamp('created_at').notNullable()
  table.timestamp('updated_at').notNullable()
}

function addLesson(table: Knex.CreateTableBuilder) {
  table.uuid('lesson_id').notNullable()
  table.foreign('lesson_id').references('id').inTable('lessons').onDelete('CASCADE')
}

/**
 * Hours of the school, weeks A and B, and the timetables with their lessons. The
 * year is repeated next to what belongs to one, so that PostgreSQL refuses to mix
 * two of them. A course, a group or a room in use cannot be deleted.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('school_years', (table) => {
      table.integer('slots_version').notNullable().defaultTo(1)
      table.integer('weeks_version').notNullable().defaultTo(1)
    })
    this.createHours()
    this.createTimetables()
    this.createLessons()
    this.createLessonLinks()
  }

  async down() {
    for (const table of TABLES.toReversed()) this.schema.dropTable(table)
    this.schema.alterTable('school_years', (table) => {
      table.dropColumns('slots_version', 'weeks_version')
    })
  }

  private createHours() {
    this.schema.createTable('day_slots', (table) => {
      addIdentity(table)
      table.uuid('school_year_id').notNullable().references('id').inTable('school_years')
      table.integer('weekday').notNullable()
      table.integer('start_minute').notNullable()
      table.integer('end_minute').notNullable()
      table.integer('counted_minutes').notNullable()
      table.boolean('has_break_after').notNullable().defaultTo(false)
      table.check('weekday between 1 and 7')
      table.check('start_minute >= 0 and end_minute > start_minute and end_minute <= 1440')
      table.check('counted_minutes > 0')
    })
    this.schema.raw(
      `alter table day_slots add constraint day_slots_overlap exclude using gist
       (school_year_id with =, weekday with =, int4range(start_minute, end_minute) with &&)`
    )

    this.schema.createTable('week_kinds', (table) => {
      addIdentity(table)
      table.uuid('school_year_id').notNullable().references('id').inTable('school_years')
      table.date('monday').notNullable()
      table.string('kind').notNullable()
      table.unique(['school_year_id', 'monday'])
      table.check('extract(isodow from monday) = 1')
      table.check("kind in ('a', 'b')")
    })
  }

  private createTimetables() {
    this.schema.createTable('timetables', (table) => {
      addIdentity(table)
      table.uuid('school_year_id').notNullable().references('id').inTable('school_years')
      table.string('name').notNullable()
      table.date('starts_on').notNullable()
      table.date('ends_on').notNullable()
      table.string('state').notNullable().defaultTo('draft')
      table.integer('version').notNullable().defaultTo(1)
      table.unique(['id', 'school_year_id'])
      table.check('ends_on >= starts_on')
      table.check("state in ('draft', 'published', 'archived')")
    })
    this.schema.raw(
      `create unique index timetables_name_any_case on timetables (school_year_id, lower(name))`
    )
    this.schema.raw(
      `alter table timetables add constraint timetables_overlap exclude using gist
       (daterange(starts_on, ends_on, '[]') with &&) where (state = 'published')`
    )
  }

  /**
   * A lesson has a number of slots before it has hours: two slots around a break
   * last longer than two that follow each other.
   */
  private createLessons() {
    this.schema.createTable('lessons', (table) => {
      addIdentity(table)
      table.uuid('timetable_id').notNullable().index()
      table.uuid('course_id').notNullable().index()
      table.uuid('school_year_id').notNullable()
      table.integer('slot_count').notNullable()
      table.integer('counted_minutes').notNullable()
      table.string('weeks').notNullable().defaultTo('all')
      table.uuid('room_type_id').nullable().references('id').inTable('room_types').index()
      table.integer('weekday').nullable()
      table.integer('start_minute').nullable()
      table.integer('end_minute').nullable()
      table.boolean('is_locked').notNullable().defaultTo(false)
      table.boolean('has_own_teachers').notNullable().defaultTo(false)
      table.boolean('has_own_groups').notNullable().defaultTo(false)
      table.integer('version').notNullable().defaultTo(1)
      table.unique(['id', 'school_year_id'])
      table
        .foreign(['timetable_id', 'school_year_id'])
        .references(['id', 'school_year_id'])
        .inTable('timetables')
        .onDelete('CASCADE')
      table
        .foreign(['course_id', 'school_year_id'])
        .references(['id', 'school_year_id'])
        .inTable('courses')
      table.check('slot_count > 0')
      table.check('counted_minutes > 0')
      table.check("weeks in ('all', 'a', 'b', 'either')")
      table.check('num_nulls(weekday, start_minute, end_minute) in (0, 3)')
      table.check('weekday between 1 and 7')
      table.check('start_minute >= 0 and end_minute > start_minute and end_minute <= 1440')
      table.check('not is_locked or weekday is not null')
    })
  }

  private createLessonLinks() {
    this.schema.createTable('lesson_teachers', (table) => {
      addLesson(table)
      table.uuid('teacher_id').notNullable().references('id').inTable('people').index()
      table.primary(['lesson_id', 'teacher_id'])
    })
    this.schema.createTable('lesson_groups', (table) => {
      table.uuid('lesson_id').notNullable()
      table.uuid('group_id').notNullable().index()
      table.uuid('school_year_id').notNullable()
      table
        .foreign(['lesson_id', 'school_year_id'])
        .references(['id', 'school_year_id'])
        .inTable('lessons')
        .onDelete('CASCADE')
      table
        .foreign(['group_id', 'school_year_id'])
        .references(['id', 'school_year_id'])
        .inTable('groups')
      table.primary(['lesson_id', 'group_id'])
    })
    this.schema.createTable('lesson_rooms', (table) => {
      addLesson(table)
      table.uuid('room_id').notNullable().references('id').inTable('rooms').index()
      table.primary(['lesson_id', 'room_id'])
    })
  }
}
