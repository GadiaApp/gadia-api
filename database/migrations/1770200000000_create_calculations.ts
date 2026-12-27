import { BaseSchema } from '@adonisjs/lucid/schema'

const ONE_OPEN = `
  create unique index calculations_one_open on calculations ((true))
  where state in ('waiting', 'running', 'stopping')
`

/**
 * Timetables asked to the solver. What is sent is kept until the result comes, to
 * send it again after a failure. What a calculation found is erased with it.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('calculations', (table) => {
      table.uuid('id').primary()
      table
        .uuid('timetable_id')
        .notNullable()
        .references('id')
        .inTable('timetables')
        .onDelete('CASCADE')
        .index()
      table.uuid('author_id').notNullable().references('id').inTable('people').index()
      table.string('state', 20).notNullable()
      table.integer('turn').notNullable().defaultTo(0)
      table.string('stage', 20).nullable()
      table.integer('unplaced_count').nullable()
      table.integer('max_seconds').notNullable()
      table.binary('request').nullable()
      table.jsonb('names').nullable()
      table.jsonb('fingerprints').notNullable()
      table.jsonb('left_out').notNullable()
      table.string('outcome', 20).nullable()
      table.string('failure', 40).nullable()
      table.jsonb('places').nullable()
      table.jsonb('findings').nullable()
      table.timestamp('silent_since').nullable()
      table.timestamp('ended_at').nullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.check("state in ('waiting', 'running', 'stopping', 'finished', 'failed', 'accepted')")
      table.check("outcome in ('complete', 'impossible', 'undecided')")
      table.check(
        "(state in ('waiting', 'running', 'stopping')) = (request is not null and names is not null)"
      )
      table.check("(state in ('finished', 'failed', 'accepted')) = (ended_at is not null)")
      table.check("(state = 'failed') = (failure is not null)")
    })
    this.schema.raw(ONE_OPEN)

    this.schema.createTable('timetable_preferences', (table) => {
      table.uuid('id').primary()
      table.jsonb('levels').notNullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
    })
    this.schema.raw(
      'create unique index timetable_preferences_one_row on timetable_preferences ((true))'
    )

    this.schema.alterTable('timetables', (table) => {
      table
        .uuid('calculation_id')
        .nullable()
        .references('id')
        .inTable('calculations')
        .onDelete('SET NULL')
        .index()
    })
  }

  async down() {
    this.schema.alterTable('timetables', (table) => {
      table.dropColumn('calculation_id')
    })
    this.schema.dropTable('timetable_preferences')
    this.schema.dropTable('calculations')
  }
}
