import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Somebody can turn a display on or off for a day, whatever its hours are.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('displays', (table) => {
      table.string('forced_power').nullable()
      table.date('forced_day').nullable()
      table.check("forced_power in ('on', 'off')", [], 'displays_forced_power_check')
      table.check('(forced_power is null) = (forced_day is null)', [], 'displays_forced_day_check')
    })
  }

  async down() {
    this.schema.alterTable('displays', (table) => {
      table.dropChecks(['displays_forced_power_check', 'displays_forced_day_check'])
      table.dropColumns('forced_power', 'forced_day')
    })
  }
}
