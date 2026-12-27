import type { DateTime } from 'luxon'
import { belongsTo, column } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { dayColumn } from '#models/day_column'
import Group from '#models/group'
import UuidModel from '#models/uuid_model'

/**
 * A class or a group that is out, on a trip for instance
 */
export default class GroupAbsence extends UuidModel {
  @column()
  declare schoolYearId: string

  @column()
  declare groupId: string

  @dayColumn()
  declare startsOn: string

  @column()
  declare startMinute: number

  @dayColumn()
  declare endsOn: string

  @column()
  declare endMinute: number

  @column()
  declare declaredBy: string

  /**
   * When the families see it. Null for at once.
   */
  @column.dateTime()
  declare shownAt: DateTime | null

  /**
   * The outing is over for the school, and the families see it until this moment
   */
  @column.dateTime()
  declare seenUntil: DateTime | null

  @belongsTo(() => Group)
  declare group: BelongsTo<typeof Group>
}
