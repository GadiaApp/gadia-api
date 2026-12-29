import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Rules set aside for a calculation, lessons that need no room, and teachers who share
 * the hours of a course instead of giving every lesson together.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('calculations', (table) => {
      table.jsonb('relaxed').notNullable().defaultTo('[]')
    })
    this.schema.alterTable('lessons', (table) => {
      table.boolean('needs_room').notNullable().defaultTo(true)
      table.check('needs_room or room_type_id is null', [], 'lessons_room_type_needs_room')
    })
    this.schema.alterTable('courses', (table) => {
      table.boolean('shares_hours').notNullable().defaultTo(false)
    })
    this.schema.alterTable('teachings', (table) => {
      table.integer('weekly_minutes').nullable()
      table.check('weekly_minutes > 0', [], 'teachings_weekly_minutes')
    })
  }

  async down() {
    this.schema.alterTable('teachings', (table) => table.dropColumn('weekly_minutes'))
    this.schema.alterTable('courses', (table) => table.dropColumn('shares_hours'))
    this.schema.alterTable('lessons', (table) => table.dropColumn('needs_room'))
    this.schema.alterTable('calculations', (table) => table.dropColumn('relaxed'))
  }
}
