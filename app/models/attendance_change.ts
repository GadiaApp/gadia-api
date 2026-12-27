import { belongsTo } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import type { Noted } from '#contracts/attendance'
import { AttendanceChangeSchema } from '#database/schema'
import Attendance from '#models/attendance'
import Person from '#models/person'

export default class AttendanceChange extends AttendanceChangeSchema {
  /**
   * Null when nothing was noted yet
   */
  declare before: Noted | null
  declare after: Noted

  /**
   * False when somebody else had noted the pupil in the meantime: this was not kept
   */
  declare isApplied: boolean

  @belongsTo(() => Attendance)
  declare attendance: BelongsTo<typeof Attendance>

  @belongsTo(() => Person, { foreignKey: 'authorId' })
  declare author: BelongsTo<typeof Person>
}
