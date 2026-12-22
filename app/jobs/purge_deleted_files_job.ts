import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import BaseJob from '#services/base_job'
import FileService from '#services/file_service'

@inject()
export default class PurgeDeletedFilesJob extends BaseJob<Record<string, never>> {
  constructor(private files: FileService) {
    super()
  }

  async handle() {
    const removed = await this.files.purgeDeleted()
    logger.info({ removed }, 'Deleted files purged')
  }
}
