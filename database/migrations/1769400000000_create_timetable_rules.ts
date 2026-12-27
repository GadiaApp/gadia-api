import type { Knex } from 'knex'
import { BaseSchema } from '@adonisjs/lucid/schema'

const TABLES = [
  'unavailabilities',
  'load_limits',
  'subject_limits',
  'subject_gaps',
  'lunch_rules',
  'site_travels',
  'lesson_links',
  'lesson_link_members',
]

const LIMITS = [
  'day_minutes',
  'half_day_minutes',
  'day_span',
  'first_start',
  'last_end',
  'free_half_days',
  'worked_half_days',
]

const LINKS = ['together', 'follow', 'no_follow', 'same_day', 'different_days', 'ordered']

const GAPS = ['half_day', 'day', 'two_days', 'no_follow', 'before']

const listed = (values: string[]) => values.map((value) => `'${value}'`).join(', ')

function addIdentity(table: Knex.CreateTableBuilder) {
  table.uuid('id').primary()
  table.timestamp('created_at').notNullable()
  table.timestamp('updated_at').notNullable()
}

function addOwned(table: Knex.CreateTableBuilder, column: string, owner: string) {
  return table.uuid(column).references('id').inTable(owner).onDelete('CASCADE').index()
}

function addGroup(table: Knex.CreateTableBuilder) {
  table.uuid('group_id').nullable().index()
  table
    .foreign(['group_id', 'school_year_id'])
    .references(['id', 'school_year_id'])
    .inTable('groups')
    .onDelete('CASCADE')
}

/**
 * What the lessons of a year have to respect, or should. A rule leaves with the
 * person, the group, the room or the subject that it is about.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('school_years', (table) => {
      table.integer('rules_version').notNullable().defaultTo(1)
    })
    this.schema.alterTable('lessons', (table) => {
      table.string('placed_week').nullable()
    })
    this.schema.raw(
      `alter table lessons add constraint lessons_placed_week_check check
       (case when weeks = 'either' and weekday is not null
         then coalesce(placed_week in ('a', 'b'), false) else placed_week is null end)`
    )
    this.createPeopleRules()
    this.createSubjectRules()
    this.createPlaceRules()
    this.createLinks()
  }

  async down() {
    for (const table of TABLES.toReversed()) this.schema.dropTable(table)
    this.schema.raw('alter table lessons drop constraint lessons_placed_week_check')
    this.schema.alterTable('lessons', (table) => table.dropColumn('placed_week'))
    this.schema.alterTable('school_years', (table) => table.dropColumn('rules_version'))
  }

  private createPeopleRules() {
    this.schema.createTable('unavailabilities', (table) => {
      addIdentity(table)
      addOwned(table, 'school_year_id', 'school_years').notNullable()
      addOwned(table, 'teacher_id', 'people').nullable()
      addGroup(table)
      addOwned(table, 'room_id', 'rooms').nullable()
      table.integer('weekday').notNullable()
      table.integer('start_minute').notNullable()
      table.integer('end_minute').notNullable()
      table.string('weeks').notNullable().defaultTo('all')
      table.boolean('is_required').notNullable()
      table.check('num_nonnulls(teacher_id, group_id, room_id) = 1')
      table.check('weekday between 1 and 7')
      table.check('start_minute >= 0 and end_minute > start_minute and end_minute <= 1440')
      table.check("weeks in ('all', 'a', 'b')")
    })

    this.schema.createTable('load_limits', (table) => {
      addIdentity(table)
      addOwned(table, 'school_year_id', 'school_years').notNullable()
      table.string('audience').notNullable()
      addOwned(table, 'teacher_id', 'people').nullable()
      addGroup(table)
      table.string('kind').notNullable()
      table.integer('value').nullable()
      table.boolean('is_required').notNullable()
      table.check("audience in ('teacher', 'class')")
      table.check("teacher_id is null or audience = 'teacher'")
      table.check("group_id is null or audience = 'class'")
      table.check(`kind in (${listed(LIMITS)})`)
      table.check('value between 0 and 1440')
      table.check('value is not null or num_nonnulls(teacher_id, group_id) = 1')
    })
    this.schema.raw(
      `create unique index load_limits_once on load_limits
       (school_year_id, audience, teacher_id, group_id, kind) nulls not distinct`
    )
  }

  private createSubjectRules() {
    this.schema.createTable('subject_limits', (table) => {
      addIdentity(table)
      addOwned(table, 'school_year_id', 'school_years').notNullable()
      addOwned(table, 'subject_id', 'subjects').notNullable()
      addGroup(table)
      table.integer('day_lessons').nullable()
      table.integer('day_minutes').nullable()
      table.boolean('is_required').notNullable()
      table.check('day_lessons > 0 and day_minutes > 0')
      table.check('group_id is not null or num_nonnulls(day_lessons, day_minutes) > 0')
    })
    this.schema.raw(
      `create unique index subject_limits_once on subject_limits
       (school_year_id, subject_id, group_id) nulls not distinct`
    )

    this.schema.createTable('subject_gaps', (table) => {
      addIdentity(table)
      addOwned(table, 'school_year_id', 'school_years').notNullable()
      addOwned(table, 'subject_id', 'subjects').notNullable()
      addOwned(table, 'other_subject_id', 'subjects').notNullable()
      table.string('kind').notNullable()
      table.boolean('is_required').notNullable()
      table.unique(['school_year_id', 'subject_id', 'other_subject_id', 'kind'])
      table.check(`kind in (${listed(GAPS)})`)
    })
  }

  private createPlaceRules() {
    this.schema.createTable('lunch_rules', (table) => {
      addIdentity(table)
      addOwned(table, 'school_year_id', 'school_years').notNullable().unique()
      table.integer('start_minute').notNullable()
      table.integer('end_minute').notNullable()
      table.integer('free_minutes').notNullable()
      table.boolean('is_required').notNullable()
      table.check('start_minute >= 0 and end_minute <= 1440')
      table.check('free_minutes between 1 and end_minute - start_minute')
    })

    this.schema.createTable('site_travels', (table) => {
      addIdentity(table)
      addOwned(table, 'site_id', 'sites').notNullable()
      addOwned(table, 'other_site_id', 'sites').notNullable()
      table.integer('minutes').notNullable()
      table.unique(['site_id', 'other_site_id'])
      table.check('site_id < other_site_id')
      table.check('minutes between 1 and 240')
    })
  }

  /**
   * The rank only matters for lessons that come one after the other.
   */
  private createLinks() {
    this.schema.alterTable('lessons', (table) => table.unique(['id', 'timetable_id']))
    this.schema.createTable('lesson_links', (table) => {
      addIdentity(table)
      addOwned(table, 'timetable_id', 'timetables').notNullable()
      table.string('kind').notNullable()
      table.boolean('is_required').notNullable()
      table.unique(['id', 'timetable_id'])
      table.check(`kind in (${listed(LINKS)})`)
    })
    this.schema.createTable('lesson_link_members', (table) => {
      table.uuid('lesson_link_id').notNullable()
      table.uuid('lesson_id').notNullable().index()
      table.uuid('timetable_id').notNullable()
      table.integer('rank').notNullable()
      table.primary(['lesson_link_id', 'lesson_id'])
      table
        .foreign(['lesson_link_id', 'timetable_id'])
        .references(['id', 'timetable_id'])
        .inTable('lesson_links')
        .onDelete('CASCADE')
      table
        .foreign(['lesson_id', 'timetable_id'])
        .references(['id', 'timetable_id'])
        .inTable('lessons')
        .onDelete('CASCADE')
    })
  }
}
