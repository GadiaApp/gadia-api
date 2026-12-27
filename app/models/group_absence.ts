import type { DateTime } from 'luxon'
import { belongsTo } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { GroupAbsenceSchema } from '#database/schema'
import Group from '#models/group'

/**
 * A class or a group that is out, on a trip for instance
 */
export default class GroupAbsence extends GroupAbsenceSchema {
  /**
   * When the families see it. Null for at once.
   */
  declare shownAt: DateTime | null

  /**
   * The outing is over for the school, and the families see it until this moment
   */
  declare seenUntil: DateTime | null

  @belongsTo(() => Group)
  declare group: BelongsTo<typeof Group>
}
