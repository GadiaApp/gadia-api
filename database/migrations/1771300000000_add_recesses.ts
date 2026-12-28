import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * A pause of at least ten minutes was already shown as a recess
 */
const FORMER_RECESSES = `
  update day_slots set has_recess_after = true
  from (
    select id, lead(start_minute) over (
      partition by school_year_id, weekday order by start_minute
    ) - end_minute as pause
    from day_slots
  ) followed
  where followed.id = day_slots.id and followed.pause >= 10 and not has_break_after`

/**
 * Recesses, that a school can forbid its lessons to cross. A long lesson can keep the
 * right to do so.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.alterTable('day_slots', (table) => {
      table.boolean('has_recess_after').notNullable().defaultTo(false)
      table.check('not (has_break_after and has_recess_after)', [], 'day_slots_one_pause')
    })
    this.schema.alterTable('school_years', (table) => {
      table.boolean('protects_recess').notNullable().defaultTo(false)
    })
    this.schema.alterTable('lessons', (table) => {
      table.boolean('can_cross_recess').notNullable().defaultTo(false)
    })
    this.schema.raw(FORMER_RECESSES)
  }

  async down() {
    this.schema.alterTable('lessons', (table) => table.dropColumn('can_cross_recess'))
    this.schema.alterTable('school_years', (table) => table.dropColumn('protects_recess'))
    this.schema.alterTable('day_slots', (table) => table.dropColumn('has_recess_after'))
  }
}
