import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import { Job } from '@adonisjs/queue'
import FileService from '#services/file_service'

@inject()
export default class PurgeDeletedFilesJob extends Job<Record<string, never>> {
  constructor(private files: FileService) {
    super()
  }

  async execute() {
    const removed = await this.files.purgeDeleted()
    logger.info({ removed }, 'Deleted files purged')
  }
}
