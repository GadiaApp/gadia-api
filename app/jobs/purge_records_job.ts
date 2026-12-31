import logger from '@adonisjs/core/services/logger'
import BaseJob from '#services/base_job'
import { purgeRecords } from '#services/pupil_record/record_purge'

export default class PurgeRecordsJob extends BaseJob<Record<string, never>> {
  async handle() {
    logger.info(await purgeRecords(), 'Old measures and words erased')
  }
}
