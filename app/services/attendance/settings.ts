import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import SchoolSettings from '#models/school_settings'
import type { HalfDayRules } from '#services/attendance/half_days'

export interface AttendanceSettings extends HalfDayRules {
  /**
   * Minutes after which a lesson that nobody has called is shown to the school life
   */
  rollCallDelay: number
}

const USUAL: AttendanceSettings = {
  rollCallDelay: 15,
  halfDayCut: 13 * 60,
  firstThreshold: 4,
  secondThreshold: 10,
  countsPartHalfDays: false,
}

/**
 * How the school follows the absences
 */
export async function readAttendanceSettings(
  client: QueryClientContract
): Promise<AttendanceSettings> {
  const row = await SchoolSettings.first({ client })
  if (!row) return USUAL
  const { rollCallDelay, halfDayCut, firstThreshold, secondThreshold, countsPartHalfDays } = row
  return { rollCallDelay, halfDayCut, firstThreshold, secondThreshold, countsPartHalfDays }
}
