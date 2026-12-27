import { DateTime } from 'luxon'
import logger from '@adonisjs/core/services/logger'
import BaseJob from '#services/base_job'
import { purgeCalculations } from '#services/solver/calculations'

export default class PurgeCalculationsJob extends BaseJob<Record<string, never>> {
  async handle() {
    logger.info({ erased: await purgeCalculations(DateTime.now()) }, 'Old calculations erased')
  }
}
