import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import BaseJob from '#services/base_job'
import DisplayPurge from '#services/displays/display_purge'

@inject()
export default class PurgeDisplaysJob extends BaseJob<Record<string, never>> {
  constructor(private purge: DisplayPurge) {
    super()
  }

  async handle() {
    logger.info(await this.purge.run(), 'Old data of the displays purged')
  }
}
