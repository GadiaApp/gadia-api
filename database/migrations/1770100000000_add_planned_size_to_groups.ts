import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * How many pupils are expected in a group that has none yet, to calculate a
 * timetable before they are enrolled.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('groups', (table) => {
      table.integer('planned_size').nullable().checkBetween([1, 1000])
    })
  }

  async down() {
    this.schema.alterTable('groups', (table) => {
      table.dropColumn('planned_size')
    })
  }
}
