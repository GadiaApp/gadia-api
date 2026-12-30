import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import AttendancePurgeService from '#services/attendance/attendance_purge_service'
import BaseJob from '#services/base_job'

@inject()
export default class PurgeAttendanceJob extends BaseJob<Record<string, never>> {
  constructor(private purge: AttendancePurgeService) {
    super()
  }

  async handle() {
    logger.info(await this.purge.run(), 'Old reasons of absences erased')
  }
}
