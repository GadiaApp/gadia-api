import { BaseSchema } from '@adonisjs/lucid/schema'

/**
 * A display can become dark by itself: between two hours, which can go past
 * midnight, or while the sun is down in its academy.
 */
export default class extends BaseSchema {
  async up() {
    this.schema.raw('alter table displays drop constraint displays_theme_check')
    this.schema.alterTable('displays', (table) => {
      table.integer('dark_from_minute').nullable()
      table.integer('dark_until_minute').nullable()
      table.string('academy').nullable()
      table.check("theme in ('light', 'dark', 'hours', 'sun')", [], 'displays_theme_check')
      table.check(
        "(theme = 'hours') = (dark_from_minute is not null)",
        [],
        'displays_dark_hours_check'
      )
      table.check(
        '(dark_from_minute is null) = (dark_until_minute is null)',
        [],
        'displays_dark_end_check'
      )
      table.check('dark_from_minute <> dark_until_minute', [], 'displays_dark_length_check')
      table.check("(theme = 'sun') = (academy is not null)", [], 'displays_academy_check')
    })
  }

  async down() {
    this.schema.raw(`update displays set theme = 'light', dark_from_minute = null,
      dark_until_minute = null, academy = null where theme in ('hours', 'sun')`)
    this.schema.alterTable('displays', (table) => {
      table.dropChecks([
        'displays_theme_check',
        'displays_dark_hours_check',
        'displays_dark_end_check',
        'displays_dark_length_check',
        'displays_academy_check',
      ])
    })
    this.schema.alterTable('displays', (table) => {
      table.dropColumns('dark_from_minute', 'dark_until_minute', 'academy')
      table.check("theme in ('light', 'dark')", [], 'displays_theme_check')
    })
  }
}
