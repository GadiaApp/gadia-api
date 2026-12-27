import { hasMany } from '@adonisjs/lucid/orm'
import type { HasMany } from '@adonisjs/lucid/types/relations'
import type { Layout, PageMoment } from '#contracts/displays'
import { DisplayPageSchema } from '#database/schema'
import DisplayPanel from '#models/display_panel'

/**
 * One of the pages that a display shows in turn
 */
export default class DisplayPage extends DisplayPageSchema {
  declare layout: Layout
  declare moment: PageMoment

  @hasMany(() => DisplayPanel, { foreignKey: 'pageId' })
  declare panels: HasMany<typeof DisplayPanel>
}
