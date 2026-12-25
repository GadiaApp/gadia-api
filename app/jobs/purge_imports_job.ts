import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import BaseJob from '#services/base_job'
import ImportPurgeService from '#services/import/import_purge_service'

@inject()
export default class PurgeImportsJob extends BaseJob<Record<string, never>> {
  constructor(private purge: ImportPurgeService) {
    super()
  }

  async handle() {
    logger.info({ closed: await this.purge.run() }, 'Old imports closed')
  }
}
