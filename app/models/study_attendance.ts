import { belongsTo } from '@adonisjs/lucid/orm'
import type { BelongsTo } from '@adonisjs/lucid/types/relations'
import { StudyAttendanceSchema } from '#database/schema'
import StudyCall from '#models/study_call'

/**
 * A pupil in a study period, there or not
 */
export default class StudyAttendance extends StudyAttendanceSchema {
  @belongsTo(() => StudyCall, { foreignKey: 'studyCallId' })
  declare call: BelongsTo<typeof StudyCall>
}
