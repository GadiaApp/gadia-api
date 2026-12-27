import type { DateTime } from 'luxon'
import { belongsTo, hasMany } from '@adonisjs/lucid/orm'
import type { BelongsTo, HasMany } from '@adonisjs/lucid/types/relations'
import type { Academy } from '#contracts/academies'
import type { DisplayKind, Orientation, Theme } from '#contracts/displays'
import { DisplaySchema } from '#database/schema'
import DisplayPage from '#models/display_page'
import Room from '#models/room'

/**
 * Information display of a hall, or small one at the door of a room
 */
export default class Display extends DisplaySchema {
  declare kind: DisplayKind
  declare orientation: Orientation
  declare theme: Theme

  /**
   * Tells when the sun is down, for a display that follows it
   */
  declare academy: Academy | null

  /**
   * Nothing moves, for a device that is too slow
   */
  declare isStill: boolean

  /**
   * Names of the teachers and of the substitutes, for a door
   */
  declare showsTeachers: boolean

  /**
   * Outside of these hours, it stays black. Null for always on.
   */
  declare onFromMinute: number | null

  /**
   * What somebody chose for a day, whatever the hours are
   */
  declare forcedPower: 'on' | 'off' | null

  declare removedAt: DateTime | null

  @hasMany(() => DisplayPage)
  declare pages: HasMany<typeof DisplayPage>

  @belongsTo(() => Room)
  declare room: BelongsTo<typeof Room>
}
