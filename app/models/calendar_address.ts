import type { DateTime } from 'luxon'
import { belongsTo, column } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { CalendarAddressSchema } from '#database/schema'
import Account from '#models/account'

/**
 * Secret address that a calendar reads, for one timetable of an account
 */
export default class CalendarAddress extends CalendarAddressSchema {
  declare kind: 'teacher' | 'pupil'

  @column({ serializeAs: null })
  declare tokenHash: string

  /**
   * Missing until a calendar has read it
   */
  declare lastReadAt: DateTime | null

  @belongsTo(() => Account)
  declare account: BelongsTo<typeof Account>
}
