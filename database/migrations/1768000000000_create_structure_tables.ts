import type { Knex } from 'knex'
import { BaseSchema } from '@adonisjs/lucid/schema'

const TABLES = [
  'term_plans',
  'terms',
  'term_plan_levels',
  'closed_periods',
  'sites',
  'room_types',
  'rooms',
  'room_type_links',
  'subjects',
]

function addIdentity(table: Knex.CreateTableBuilder) {
  table.uuid('id').primary()
  table.timestamp('created_at').notNullable()
  table.timestamp('updated_at').notNullable()
}

function addPeriod(table: Knex.CreateTableBuilder) {
  table.date('starts_on').notNullable()
  table.date('ends_on').notNullable()
  table.check('ends_on >= starts_on')
}

/**
 * Calendar, rooms and subjects of the school. Only what belongs to a single row
 * leaves with it: the terms of a plan, or the types of a room. Any other row in
 * use cannot be deleted.
 */
export default class extends BaseSchema {
  async up() {
    this.createCalendar()
    this.createRooms()
    this.schema.createTable('subjects', (table) => {
      addIdentity(table)
      table.string('name').notNullable()
      table.string('short_name').notNullable()
      table.string('code').nullable().unique()
      table.integer('colour').notNullable()
      table.boolean('is_active').notNullable().defaultTo(true)
      table.check('colour between 1 and 14')
    })
    this.uniqueName('subjects')
    this.uniqueName('levels')
  }

  async down() {
    this.schema.raw('drop index levels_name_any_case')
    for (const table of TABLES.toReversed()) this.schema.dropTable(table)
  }

  /**
   * The year is repeated next to each level: PostgreSQL can then refuse a
   * second plan for the same level. The terms are compared at the end of the
   * change, since moving one makes it cross the next for a moment.
   */
  private createCalendar() {
    this.schema.createTable('term_plans', (table) => {
      addIdentity(table)
      table.uuid('school_year_id').notNullable().references('id').inTable('school_years')
      table.string('name').notNullable()
      table.integer('version').notNullable().defaultTo(1)
      table.unique(['id', 'school_year_id'])
    })
    this.uniqueName('term_plans', ['school_year_id'])

    this.schema.createTable('terms', (table) => {
      addIdentity(table)
      table.uuid('term_plan_id').notNullable()
      table.foreign('term_plan_id').references('id').inTable('term_plans').onDelete('CASCADE')
      table.string('name').notNullable()
      addPeriod(table)
    })
    this.schema.raw(
      `alter table terms add constraint terms_overlap
       exclude using gist (term_plan_id with =, daterange(starts_on, ends_on, '[]') with &&)
       deferrable initially deferred`
    )

    this.schema.createTable('term_plan_levels', (table) => {
      table.uuid('term_plan_id').notNullable()
      table.uuid('school_year_id').notNullable()
      table.uuid('level_id').notNullable().references('id').inTable('levels')
      table
        .foreign(['term_plan_id', 'school_year_id'])
        .references(['id', 'school_year_id'])
        .inTable('term_plans')
        .onDelete('CASCADE')
      table.primary(['term_plan_id', 'level_id'])
      table.unique(['school_year_id', 'level_id'])
    })

    this.schema.createTable('closed_periods', (table) => {
      addIdentity(table)
      table.uuid('school_year_id').notNullable().references('id').inTable('school_years').index()
      table.string('name').notNullable()
      addPeriod(table)
    })
  }

  private createRooms() {
    this.schema.createTable('sites', (table) => {
      addIdentity(table)
      table.string('name').notNullable()
      table.text('address').nullable()
    })
    this.uniqueName('sites')

    this.schema.createTable('room_types', (table) => {
      addIdentity(table)
      table.string('name').notNullable()
    })
    this.uniqueName('room_types')

    this.schema.createTable('rooms', (table) => {
      addIdentity(table)
      table.uuid('site_id').notNullable().references('id').inTable('sites')
      table.string('name').notNullable()
      table.integer('capacity').nullable()
      table.boolean('is_active').notNullable().defaultTo(true)
      table.check('capacity > 0')
    })
    this.uniqueName('rooms', ['site_id'])

    this.schema.createTable('room_type_links', (table) => {
      table.uuid('room_id').notNullable()
      table.foreign('room_id').references('id').inTable('rooms').onDelete('CASCADE')
      table.uuid('room_type_id').notNullable().references('id').inTable('room_types').index()
      table.primary(['room_id', 'room_type_id'])
    })
  }

  /**
   * "Maths" and "maths" are the same name
   */
  private uniqueName(table: string, columns: string[] = []) {
    this.schema.raw(
      `create unique index ${table}_name_any_case on ${table} (${[...columns, 'lower(name)'].join(', ')})`
    )
  }
}
