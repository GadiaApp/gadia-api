import type { AttendanceState, ExitPlace } from '#contracts/attendance'
import { AttendanceSchema } from '#database/schema'

export default class Attendance extends AttendanceSchema {
  declare state: AttendanceState
  declare exitTo: ExitPlace | null

  /**
   * Noted by the school life or the management, and not by the teacher of the lesson
   */
  declare isFromSchool: boolean
}
