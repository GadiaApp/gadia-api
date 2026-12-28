import { hasMany } from '@adonisjs/lucid/orm'
import type { HasMany } from '@adonisjs/lucid/types/relations'
import { StudyCallSchema } from '#database/schema'
import type { StudyPlace } from '#contracts/leave'
import StudyAttendance from '#models/study_attendance'

/**
 * The roll call of a place where the pupils without a lesson are
 */
export default class StudyCall extends StudyCallSchema {
  declare place: StudyPlace

  @hasMany(() => StudyAttendance)
  declare attendances: HasMany<typeof StudyAttendance>
}
