import type { Knex } from 'knex'
import { BaseSchema } from '@adonisjs/lucid/schema'

const TABLES = [
  'people',
  'accounts',
  'school_years',
  'levels',
  'groups',
  'enrolments',
  'teachings',
  'guardianships',
  'staff_roles',
  'staff_role_levels',
]

function addIdentity(table: Knex.CreateTableBuilder) {
  table.uuid('id').primary()
  table.timestamp('created_at').notNullable()
  table.timestamp('updated_at').notNullable()
}

/**
 * Both days are included. Without a last day, the link goes on.
 */
function addPeriod(table: Knex.CreateTableBuilder) {
  table.date('starts_on').notNullable()
  table.date('ends_on').nullable()
  table.check('ends_on >= starts_on')
}

/**
 * PostgreSQL refuses by itself the links that overlap. The extension
 * "btree_gist" lets one constraint compare both an identifier and a period.
 * Nothing is deleted in cascade: a person who has links must stay.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.raw('create extension if not exists btree_gist')
    this.createPeople()
    this.createStructure()
    this.createLinks()
  }

  async down() {
    for (const table of TABLES.toReversed()) this.schema.dropTable(table)
  }

  private createPeople() {
    this.schema.createTable('people', (table) => {
      addIdentity(table)
      table.string('last_name').notNullable()
      table.string('first_name').notNullable()
      table.string('usage_name').nullable()
      table.date('birth_date').nullable()
      table.string('contact_email').nullable()
      table.string('phone').nullable()
      table.text('postal_address').nullable()
      table.boolean('is_contact_confidential').notNullable().defaultTo(false)
    })

    this.schema.createTable('accounts', (table) => {
      addIdentity(table)
      table.uuid('person_id').notNullable().unique().references('id').inTable('people')
      table.string('login', 80).notNullable().unique()
      table.string('password_hash').nullable()
      table.enum('status', ['pending', 'active', 'disabled']).notNullable().defaultTo('pending')
      table.string('recovery_email').nullable()
      table.timestamp('recovery_email_verified_at').nullable()
      table.check("login ~ '^[a-z0-9][a-z0-9.-]*$'")
      table.check("status <> 'active' or password_hash is not null")
    })
  }

  private createStructure() {
    this.schema.createTable('school_years', (table) => {
      addIdentity(table)
      table.string('name').notNullable().unique()
      table.date('starts_on').notNullable()
      table.date('ends_on').notNullable()
      table.check('ends_on >= starts_on')
    })
    this.excludeOverlaps('school_years', [])

    this.schema.createTable('levels', (table) => {
      addIdentity(table)
      table.string('name').notNullable().unique()
      table.integer('position').notNullable()
    })

    this.schema.createTable('groups', (table) => {
      addIdentity(table)
      table.uuid('school_year_id').notNullable().references('id').inTable('school_years')
      table.enum('kind', ['class', 'group']).notNullable()
      table.string('name').notNullable()
      table.uuid('level_id').nullable().references('id').inTable('levels')
      table.unique(['school_year_id', 'kind', 'name'])
      table.unique(['id', 'kind'])
    })
  }

  private createLinks() {
    this.schema.createTable('enrolments', (table) => {
      addIdentity(table)
      table.uuid('pupil_id').notNullable().references('id').inTable('people')
      table.uuid('group_id').notNullable().index()
      table.string('kind').notNullable()
      table.foreign(['group_id', 'kind']).references(['id', 'kind']).inTable('groups')
      addPeriod(table)
    })
    this.excludeOverlaps('enrolments', ['pupil_id', 'group_id'])
    this.excludeOverlaps('enrolments', ['pupil_id'], "kind = 'class'")

    this.schema.createTable('teachings', (table) => {
      addIdentity(table)
      table.uuid('teacher_id').notNullable().references('id').inTable('people')
      table.uuid('group_id').notNullable().references('id').inTable('groups').index()
      table.string('subject').notNullable()
      addPeriod(table)
    })
    this.excludeOverlaps('teachings', ['teacher_id', 'group_id', 'subject'])

    this.schema.createTable('guardianships', (table) => {
      addIdentity(table)
      table.uuid('pupil_id').notNullable().references('id').inTable('people')
      table.uuid('guardian_id').notNullable().references('id').inTable('people').index()
      table.enum('access', ['full', 'follow', 'none']).notNullable()
      table.check('pupil_id <> guardian_id')
      addPeriod(table)
    })
    this.excludeOverlaps('guardianships', ['pupil_id', 'guardian_id'])

    this.schema.createTable('staff_roles', (table) => {
      addIdentity(table)
      table.uuid('person_id').notNullable().references('id').inTable('people')
      table.enum('role', ['school_life', 'management', 'admin']).notNullable()
      addPeriod(table)
    })
    this.excludeOverlaps('staff_roles', ['person_id', 'role'])

    this.schema.createTable('staff_role_levels', (table) => {
      table.uuid('staff_role_id').notNullable().references('id').inTable('staff_roles')
      table.uuid('level_id').notNullable().references('id').inTable('levels')
      table.primary(['staff_role_id', 'level_id'])
    })
  }

  /**
   * Forbids two rows with the same columns on the same day
   */
  private excludeOverlaps(table: string, columns: string[], condition?: string) {
    const equalities = columns.map((column) => `${column} with =`)
    const period = "daterange(starts_on, ends_on, '[]') with &&"
    const filter = condition ? ` where (${condition})` : ''
    const name = [table, ...columns, 'overlap'].join('_')
    this.schema.raw(
      `alter table ${table} add constraint ${name} exclude using gist (${[...equalities, period].join(', ')})${filter}`
    )
  }
}
