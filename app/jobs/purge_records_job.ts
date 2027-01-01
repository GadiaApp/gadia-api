import logger from '@adonisjs/core/services/logger'
import BaseJob from '#services/base_job'
import { purgeRecords } from '#services/pupil_record/record_purge'
import { purgeChoices } from '#services/year_plan/choices'

export default class PurgeRecordsJob extends BaseJob<Record<string, never>> {
  async handle() {
    logger.info(await purgeRecords(), 'Old measures and words erased')
    logger.info(await purgeChoices(), 'Choices of the former years erased')
  }
}
