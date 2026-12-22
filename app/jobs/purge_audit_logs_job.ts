import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import AuditPurgeService from '#services/audit_purge_service'
import BaseJob from '#services/base_job'

@inject()
export default class PurgeAuditLogsJob extends BaseJob<Record<string, never>> {
  constructor(private purge: AuditPurgeService) {
    super()
  }

  async handle() {
    const removed = await this.purge.run()
    logger.info({ removed }, 'Old audit logs purged')
  }
}
