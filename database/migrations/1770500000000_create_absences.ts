import { randomUUID } from 'node:crypto'
import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * The legitimate reasons of article L. 131-8 of the code of education, then the usual ones. Each
 * school changes them.
 */
const REASONS = [
  { name: 'Maladie', is_valid: true, is_counted: false, is_health: true },
  { name: 'Maladie contagieuse d’un proche', is_valid: true, is_counted: false, is_health: true },
  { name: 'Réunion solennelle de famille', is_valid: true, is_counted: false, is_health: false },
  { name: 'Transports', is_valid: true, is_counted: false, is_health: false },
  {
    name: 'Absence des responsables que l’enfant suit',
    ...{ is_valid: true, is_counted: false, is_health: false },
  },
  { name: 'Sortie ou activité de l’école', is_valid: true, is_counted: false, is_health: false },
  { name: 'Motif non recevable', is_valid: false, is_counted: true, is_health: false },
]

/**
 * What the roll calls of one day say of a pupil, and what was decided about it. The first part
 * is written again after each roll call: see "app/services/absences".
 */
export default class extends BaseSchema {
  async up() {
    this.schema.createTable('absence_reasons', (table) => {
      table.uuid('id').primary()
      table.string('name').notNullable()
      table.boolean('is_valid').notNullable()
      table.boolean('is_counted').notNullable()
      table.boolean('is_health').notNullable()
      table.boolean('is_shown_to_family').notNullable().defaultTo(true)
      table.integer('position').notNullable()
      table.timestamp('withdrawn_at').nullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
    })
    this.schema.raw(
      'create unique index absence_reasons_name_any_case on absence_reasons (lower(name))'
    )

    this.schema.createTable('absences', (table) => {
      table.uuid('id').primary()
      table.uuid('pupil_id').notNullable().references('id').inTable('people')
      table.date('held_on').notNullable().index()
      table.integer('start_minute').notNullable()
      table.integer('end_minute').notNullable()
      table.boolean('is_over').notNullable()
      table
        .uuid('reason_id')
        .nullable()
        .references('id')
        .inTable('absence_reasons')
        .onDelete('RESTRICT')
        .index()
      table.string('family_state', 20).notNullable().defaultTo('none')
      table.string('school_state', 20).notNullable().defaultTo('open')
      table.text('comment').nullable()
      table.boolean('is_to_review').notNullable().defaultTo(false)
      table.uuid('handled_by').nullable().references('id').inTable('people')
      table.timestamp('handled_at').nullable()
      table.timestamp('voided_at').nullable()
      table.integer('version').notNullable().defaultTo(1)
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.index(['pupil_id', 'held_on'])
      table.check('start_minute < end_minute')
      table.check("family_state in ('none', 'justified', 'asked')")
      table.check("school_state in ('open', 'accepted', 'refused')")
      table.check('(handled_by is null) = (handled_at is null)')
    })
    this.schema.raw(
      `alter table absences add constraint absences_overlap
      exclude using gist (pupil_id with =, held_on with =, int4range(start_minute, end_minute) with &&)
      where (voided_at is null) deferrable initially deferred`
    )

    this.defer(async (db) => {
      const now = new Date()
      await db.table('absence_reasons').multiInsert(
        REASONS.map((reason, position) => ({
          ...reason,
          ...{ id: randomUUID(), position, created_at: now, updated_at: now },
        }))
      )
    })
  }

  async down() {
    this.schema.dropTable('absences')
    this.schema.dropTable('absence_reasons')
  }
}
