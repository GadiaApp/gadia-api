import { randomUUID } from 'node:crypto'
import { BaseSchema } from '@adonisjs/lucid/schema'

const TEMPLATES = [
  {
    kind: 'absences',
    name: 'Absence sans réponse',
    subject: 'Absence : {élève}, {classe}',
    body: `Madame, Monsieur,

{élève} n’était pas en cours aux moments suivants. Sauf erreur de notre part, nous n’avons reçu aucune explication.

{absences}

Merci de nous en donner le motif, dans Gadia ou par écrit.

La vie scolaire`,
  },
  {
    kind: 'threshold',
    name: 'Demi-journées manquées',
    subject: 'Assiduité : {élève}, {classe}',
    body: `Madame, Monsieur,

{élève} a manqué {demi-journées} sans motif valable en {mois}.

Nous souhaitons en parler avec vous. Merci de prendre contact avec la vie scolaire.

La vie scolaire`,
  },
  {
    kind: 'summons',
    name: 'Rendez-vous',
    subject: 'Rendez-vous : {élève}, {classe}',
    body: `Madame, Monsieur,

Nous vous invitons à un rendez-vous pour parler de la scolarité de votre enfant, {élève}. Il aura lieu le {jour} à {heure}, {lieu}.

Si ce moment ne vous convient pas, merci de prévenir la vie scolaire.

La vie scolaire`,
  },
]

/**
 * Letters on paper: the texts of the school, and those that were made. The file itself is never
 * kept, it is made again at each print.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('school_settings', (table) => {
      table.integer('reminder_days').notNullable().defaultTo(8)
      table.text('letterhead').nullable()
    })
    this.schema.createTable('letter_templates', (table) => {
      table.uuid('id').primary()
      table.string('kind', 20).notNullable()
      table.string('name', 100).notNullable()
      table.string('subject', 150).notNullable()
      table.text('body').notNullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
      table.check("kind in ('absences', 'threshold', 'summons')")
    })
    this.schema.raw(
      'create unique index letter_templates_name_any_case on letter_templates (lower(name))'
    )
    this.schema.createTable('letters', (table) => {
      table.uuid('id').primary()
      table.uuid('batch_id').notNullable().index()
      table.uuid('pupil_id').notNullable().references('id').inTable('people').index()
      table.uuid('author_id').notNullable().references('id').inTable('people').index()
      table.string('name', 100).notNullable()
      table.jsonb('content').notNullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
    })
    this.schema.createTable('letter_absences', (table) => {
      table.uuid('letter_id').notNullable().references('letters.id').onDelete('cascade')
      table.uuid('absence_id').notNullable().references('absences.id').onDelete('cascade').index()
      table.primary(['letter_id', 'absence_id'])
    })
    this.defer(async (db) => {
      const now = new Date()
      await db
        .table('letter_templates')
        .multiInsert(
          TEMPLATES.map((one) => ({ ...one, id: randomUUID(), created_at: now, updated_at: now }))
        )
    })
  }

  async down() {
    this.schema.dropTable('letter_absences')
    this.schema.dropTable('letters')
    this.schema.dropTable('letter_templates')
    this.schema.alterTable('school_settings', (table) => {
      table.dropColumns('reminder_days', 'letterhead')
    })
  }
}
