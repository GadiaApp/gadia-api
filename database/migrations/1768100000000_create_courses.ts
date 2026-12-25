import type { Knex } from 'knex'
import { BaseSchema } from '@adonisjs/lucid/schema'

function addIdentity(table: Knex.CreateTableBuilder) {
  table.uuid('id').primary()
  table.timestamp('created_at').notNullable()
  table.timestamp('updated_at').notNullable()
}

/**
 * Subjects were free text. Each different one becomes a subject, unless the
 * school already has it.
 */
const CREATE_SUBJECTS = `
  insert into subjects (id, created_at, updated_at, name, short_name, colour)
  select gen_random_uuid(), now(), now(), name, trim(left(name, 20)),
    (row_number() over (order by name) - 1) % 14 + 1
  from (select min(subject) as name from teachings group by lower(subject)) used
  where not exists (select from subjects where lower(subjects.name) = lower(used.name))
`

/**
 * The people who taught the same subject to a group now share its course.
 */
const CREATE_COURSES = `
  create temporary table former_courses on commit drop as
  select gen_random_uuid() as id, group_id, subject
  from teachings group by group_id, subject
`

const FILL_COURSES = `
  insert into courses (id, created_at, updated_at, school_year_id, subject_id)
  select former.id, now(), now(), groups.school_year_id, subjects.id
  from former_courses former
  join groups on groups.id = former.group_id
  join subjects on lower(subjects.name) = lower(former.subject)
`

const FILL_COURSE_GROUPS = `
  insert into course_groups (course_id, group_id, school_year_id)
  select courses.id, former.group_id, courses.school_year_id
  from former_courses former join courses on courses.id = former.id
`

const LINK_TEACHINGS = `
  update teachings set course_id = former.id from former_courses former
  where former.group_id = teachings.group_id and former.subject = teachings.subject
`

/**
 * Separates what is taught from who teaches it: a course stays the same when a
 * substitute comes. The year is repeated next to each group, so that PostgreSQL
 * refuses a course and a group of two different years.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('groups', (table) => table.unique(['id', 'school_year_id']))

    this.schema.createTable('courses', (table) => {
      addIdentity(table)
      table.uuid('school_year_id').notNullable().references('id').inTable('school_years').index()
      table.uuid('subject_id').notNullable().references('id').inTable('subjects').index()
      table.integer('weekly_minutes').nullable()
      table.integer('version').notNullable().defaultTo(1)
      table.unique(['id', 'school_year_id'])
      table.check('weekly_minutes > 0')
    })
    this.schema.createTable('course_groups', (table) => {
      table.uuid('course_id').notNullable()
      table.uuid('group_id').notNullable().index()
      table.uuid('school_year_id').notNullable()
      table
        .foreign(['course_id', 'school_year_id'])
        .references(['id', 'school_year_id'])
        .inTable('courses')
        .onDelete('CASCADE')
      table
        .foreign(['group_id', 'school_year_id'])
        .references(['id', 'school_year_id'])
        .inTable('groups')
      table.primary(['course_id', 'group_id'])
    })
    this.moveTeachings()

    this.schema.createTable('head_teachers', (table) => {
      addIdentity(table)
      table.uuid('teacher_id').notNullable().references('id').inTable('people').index()
      table.uuid('group_id').notNullable()
      table.string('kind').notNullable().defaultTo('class')
      table.foreign(['group_id', 'kind']).references(['id', 'kind']).inTable('groups')
      table.date('starts_on').notNullable()
      table.date('ends_on').nullable()
      table.check('ends_on >= starts_on')
      table.check("kind = 'class'")
    })
    this.excludeOverlaps('head_teachers', ['group_id', 'teacher_id'])
  }

  async down() {
    throw new Error('This migration cannot be undone: restore the backup made before the update.')
  }

  /**
   * The constraint on the former columns leaves with them.
   */
  private moveTeachings() {
    this.schema.alterTable('teachings', (table) => {
      table.uuid('course_id').nullable().references('id').inTable('courses').index()
    })
    for (const query of [
      CREATE_SUBJECTS,
      CREATE_COURSES,
      FILL_COURSES,
      FILL_COURSE_GROUPS,
      LINK_TEACHINGS,
    ]) {
      this.schema.raw(query)
    }
    this.schema.alterTable('teachings', (table) => {
      table.dropNullable('course_id')
      table.dropColumns('group_id', 'subject')
    })
    this.excludeOverlaps('teachings', ['teacher_id', 'course_id'])
  }

  private excludeOverlaps(table: string, columns: string[]) {
    const equalities = columns.map((column) => `${column} with =`)
    const period = "daterange(starts_on, ends_on, '[]') with &&"
    this.schema.raw(
      `alter table ${table} add constraint ${[table, ...columns, 'overlap'].join('_')}
       exclude using gist (${[...equalities, period].join(', ')})`
    )
  }
}
