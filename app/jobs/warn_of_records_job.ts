import logger from '@adonisjs/core/services/logger'
import BaseJob from '#services/base_job'
import { warnOfRecords } from '#services/pupil_record/warn'

/**
 * Warns the families of what was published since the last time
 */
export default class WarnOfRecordsJob extends BaseJob<Record<string, never>> {
  async handle() {
    const { warned } = await warnOfRecords()
    if (warned > 0) logger.info({ warned }, 'Families warned')
  }
}
