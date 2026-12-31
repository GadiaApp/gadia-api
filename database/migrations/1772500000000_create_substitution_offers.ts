import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Lessons that some teachers can take. The offer keeps what they were told: it no longer holds once
 * the lesson has another time or another teacher. An answer is a refusal: taking the lesson closes
 * the offer.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('school_settings', (table) => {
      table.boolean('offers_substitutions').notNullable().defaultTo(false)
    })

    this.schema.createTable('substitution_offers', (table) => {
      table.uuid('id').primary()
      table
        .uuid('occurrence_id')
        .notNullable()
        .references('id')
        .inTable('occurrences')
        .onDelete('CASCADE')
        .index()
      table
        .uuid('absent_id')
        .nullable()
        .references('id')
        .inTable('people')
        .onDelete('CASCADE')
        .index()
      table.date('held_on').notNullable().index()
      table.integer('start_minute').notNullable()
      table.integer('end_minute').notNullable()
      table.boolean('is_urgent').notNullable()
      table
        .uuid('offered_by')
        .notNullable()
        .references('id')
        .inTable('people')
        .onDelete('CASCADE')
        .index()
      table
        .uuid('taken_by')
        .nullable()
        .references('id')
        .inTable('people')
        .onDelete('SET NULL')
        .index()
      table.timestamp('taken_at').nullable()
      table.timestamp('created_at').notNullable()
      table.timestamp('updated_at').notNullable()
    })
    this.schema.raw(`create unique index substitution_offers_one_open
      on substitution_offers (occurrence_id) where taken_at is null`)

    this.schema.createTable('substitution_offer_teachers', (table) => {
      table
        .uuid('offer_id')
        .notNullable()
        .references('id')
        .inTable('substitution_offers')
        .onDelete('CASCADE')
      table
        .uuid('teacher_id')
        .notNullable()
        .references('id')
        .inTable('people')
        .onDelete('CASCADE')
        .index()
      table.timestamp('declined_at').nullable()
      table.primary(['offer_id', 'teacher_id'])
    })
  }

  async down() {
    this.schema.dropTable('substitution_offer_teachers')
    this.schema.dropTable('substitution_offers')
    this.schema.alterTable('school_settings', (table) => table.dropColumn('offers_substitutions'))
  }
}
