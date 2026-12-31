import { randomUUID } from 'node:crypto'
import type { Knex } from 'knex'
import { BaseSchema } from '@adonisjs/lucid/schema'

const KINDS = [
  'Travail non fait',
  'Perturbation du cours',
  'Insolence',
  'Violence verbale',
  'Violence physique',
  'Dégradation',
  'Téléphone portable',
  'Autre',
]

const LETTER = {
  kind: 'measure',
  name: 'Punition ou sanction',
  subject: '{mesure} : {élève}, {classe}',
  body: `Madame, Monsieur,

Nous vous informons de la mesure suivante concernant {élève} : {mesure}.

Motif : {motif}

{précisions}

Nous restons à votre disposition pour en parler.

{établissement}`,
}

function addIdentity(table: Knex.CreateTableBuilder) {
  table.uuid('id').primary()
  table.timestamp('created_at').notNullable()
  table.timestamp('updated_at').notNullable()
}

const refersTo = (table: Knex.CreateTableBuilder, column: string, to: string) =>
  table.uuid(column).references('id').inTable(to).index()

const EXCLUSIONS = "('class_exclusion', 'school_exclusion')"
const DECISIONS = `('warning', 'reprimand', 'community_service', 'class_exclusion',
  'school_exclusion', 'expulsion', 'access_ban')`

/**
 * What the school notes of the behaviour of a pupil. An incident stays between those who handle
 * it; a measure and a word of the notebook are each about one pupil, whose family reads them.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('school_settings', (table) => {
      table.integer('publication_minute').nullable().defaultTo(1080)
    })
    this.schema.raw(`alter table school_settings add constraint school_settings_publication_minute
      check (publication_minute between 420 and 1199)`)

    this.schema.createTable('incident_kinds', (table) => {
      addIdentity(table)
      table.string('name', 100).notNullable()
      table.integer('position').notNullable()
      table.timestamp('withdrawn_at').nullable()
    })
    this.schema.raw(
      'create unique index incident_kinds_name_any_case on incident_kinds (lower(name))'
    )

    this.schema.createTable('incidents', (table) => {
      addIdentity(table)
      refersTo(table, 'kind_id', 'incident_kinds').notNullable()
      refersTo(table, 'author_id', 'people').notNullable()
      refersTo(table, 'occurrence_id', 'occurrences').nullable().onDelete('SET NULL')
      table.date('happened_on').notNullable().index()
      table.integer('minute').nullable()
      table.string('place', 100).nullable()
      table.text('facts').notNullable()
      table.string('state', 20).notNullable()
      table.text('notes').nullable()
      table.text('answer').nullable()
      table.date('erased_on').notNullable()
      table.integer('version').notNullable()
      table.check("state in ('open', 'handled')")
      table.check('minute between 0 and 1439')
    })

    this.schema.createTable('incident_people', (table) => {
      table.uuid('incident_id').notNullable().references('incidents.id').onDelete('CASCADE')
      table.uuid('pupil_id').notNullable().references('people.id').index()
      table.string('part', 20).notNullable()
      table.primary(['incident_id', 'pupil_id'])
      table.boolean('is_reported').notNullable()
      table.check("part in ('author', 'victim', 'witness')")
    })

    this.schema.createTable('measures', (table) => {
      addIdentity(table)
      refersTo(table, 'pupil_id', 'people').notNullable()
      refersTo(table, 'author_id', 'people').notNullable()
      refersTo(table, 'incident_id', 'incidents').nullable().onDelete('SET NULL')
      refersTo(table, 'occurrence_id', 'occurrences').nullable().onDelete('SET NULL')
      refersTo(table, 'room_id', 'rooms').nullable()
      refersTo(table, 'supervisor_id', 'people').nullable()
      refersTo(table, 'pronounced_by', 'people').nullable()
      refersTo(table, 'statement_id', 'absence_statements').nullable().onDelete('SET NULL')
      table.string('type', 30).notNullable()
      table.string('state', 20).notNullable()
      table.text('reason').notNullable()
      table.text('task').nullable()
      table.date('starts_on').nullable().index()
      table.date('ends_on').nullable()
      table.integer('start_minute').nullable()
      table.integer('end_minute').nullable()
      table.integer('hours').nullable()
      table.string('decided_by', 10).nullable()
      table.date('heard_on').nullable()
      table.date('suspended_until').nullable()
      table.date('lifted_on').nullable()
      table.date('given_on').nullable()
      table.date('erased_on').nullable()
      table.timestamp('shown_from').nullable()
      table.timestamp('warned_at').nullable()
      table.integer('version').notNullable()
      table.check("state in ('prepared', 'given', 'done', 'missed', 'cancelled')")
      table.check(`type in ('apology', 'work', 'detention', 'lesson_exclusion')
        or type in ${DECISIONS}`)
      table.check("decided_by in ('head', 'board')")
      table.check('ends_on is null or starts_on <= ends_on')
      table.check('(start_minute is null) = (end_minute is null)')
      table.check('start_minute >= 0 and end_minute > start_minute and end_minute <= 1440')
      table.check('hours between 1 and 20')
    })
    this.schema.raw(`alter table measures add constraint measures_suspended
      check (suspended_until is null
        or type in ('community_service', 'class_exclusion', 'school_exclusion', 'expulsion'))`)
    this.schema.raw(`alter table measures add constraint measures_prepared
      check (state <> 'prepared' or (shown_from is null and given_on is null and type in ${DECISIONS}))`)
    this.schema.raw(`alter table measures add constraint measures_given
      check (state = 'prepared' or (given_on is not null
        and (type not in ${DECISIONS} or pronounced_by is not null)
        and (type <> 'expulsion' or decided_by = 'board')
        and (type not in ${EXCLUSIONS} or starts_on is not null and ends_on is not null
          or suspended_until is not null and lifted_on is null)))`)

    this.schema.createTable('notebook_entries', (table) => {
      addIdentity(table)
      refersTo(table, 'pupil_id', 'people').notNullable()
      refersTo(table, 'author_id', 'people').notNullable()
      table.string('kind', 20).notNullable()
      table.text('text').notNullable()
      table.boolean('needs_signature').notNullable()
      table.date('written_on').notNullable()
      table.date('erased_on').notNullable()
      table.timestamp('shown_from').nullable()
      table.timestamp('warned_at').nullable()
      table.integer('version').notNullable()
      table.check("kind in ('remark', 'praise', 'news')")
    })

    this.schema.createTable('record_signatures', (table) => {
      addIdentity(table)
      table.uuid('measure_id').nullable().references('measures.id').onDelete('CASCADE')
      table.uuid('entry_id').nullable().references('notebook_entries.id').onDelete('CASCADE')
      refersTo(table, 'guardian_id', 'people').notNullable()
      table.unique(['measure_id', 'guardian_id'])
      table.unique(['entry_id', 'guardian_id'])
      table.check('(measure_id is null) <> (entry_id is null)')
    })

    this.schema.alterTable('letters', (table) => {
      table.uuid('measure_id').nullable().references('measures.id').onDelete('CASCADE').index()
    })
    this.schema.raw(`alter table letter_templates drop constraint letter_templates_kind_check`)
    this.schema.raw(`alter table letter_templates add constraint letter_templates_kind
      check (kind in ('absences', 'threshold', 'summons', 'measure'))`)

    this.defer(async (db) => {
      const now = new Date()
      const dates = { created_at: now, updated_at: now }
      await db
        .table('incident_kinds')
        .multiInsert(
          KINDS.map((name, position) => ({ id: randomUUID(), name, position, ...dates }))
        )
      const taken = await db
        .from('letter_templates')
        .whereRaw('lower(name) = lower(?)', [LETTER.name])
        .first()
      if (!taken)
        await db.table('letter_templates').insert({ ...LETTER, id: randomUUID(), ...dates })
    })
  }

  async down() {
    this.schema.raw("delete from letter_templates where kind = 'measure'")
    this.schema.raw('alter table letter_templates drop constraint letter_templates_kind')
    this.schema.raw(`alter table letter_templates add constraint letter_templates_kind_check
      check (kind in ('absences', 'threshold', 'summons'))`)
    this.schema.alterTable('letters', (table) => table.dropColumn('measure_id'))
    for (const name of [
      'record_signatures',
      'notebook_entries',
      'measures',
      'incident_people',
      'incidents',
      'incident_kinds',
    ])
      this.schema.dropTable(name)
    this.schema.alterTable('school_settings', (table) => table.dropColumn('publication_minute'))
  }
}
