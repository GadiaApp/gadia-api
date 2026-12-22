import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import { Job } from '@adonisjs/queue'
import AuditPurgeService from '#services/audit_purge_service'

@inject()
export default class PurgeAuditLogsJob extends Job<Record<string, never>> {
  constructor(private purge: AuditPurgeService) {
    super()
  }

  async execute() {
    const removed = await this.purge.run()
    logger.info({ removed }, 'Old audit logs purged')
  }
}
