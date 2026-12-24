import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import BaseJob from '#services/base_job'
import LogPurgeService from '#services/log_purge_service'

@inject()
export default class PurgeLogsJob extends BaseJob<Record<string, never>> {
  constructor(private purge: LogPurgeService) {
    super()
  }

  async handle() {
    logger.info(await this.purge.run(), 'Old logs purged')
  }
}
