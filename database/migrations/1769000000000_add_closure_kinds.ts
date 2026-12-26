import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * Tells holidays from public holidays and bridges. A period that already exists
 * is taken for holidays, unless it lasts a single day.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('closed_periods', (table) => {
      table.string('kind').nullable()
    })
    this.schema.raw(`
      update closed_periods
      set kind = case when starts_on = ends_on then 'public_holiday' else 'holidays' end
    `)
    this.schema.alterTable('closed_periods', (table) => {
      table.dropNullable('kind')
      table.check("kind in ('holidays', 'public_holiday', 'bridge')", [], 'closed_periods_kind')
    })
  }

  async down() {
    this.schema.alterTable('closed_periods', (table) => {
      table.dropColumn('kind')
    })
  }
}
