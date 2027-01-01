import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * A waiting group holds the pupils of a level who have no class yet. It says where they go, and
 * nobody teaches it.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('groups', (table) => {
      table.boolean('is_waiting').notNullable().defaultTo(false)
      table.check(
        "not is_waiting or (kind = 'group' and level_id is not null)",
        [],
        'groups_waiting_level'
      )
    })
  }

  async down() {
    this.schema.alterTable('groups', (table) => table.dropColumn('is_waiting'))
  }
}
