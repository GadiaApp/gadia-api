import { BaseCommand } from '@adonisjs/core/ace'
import AuditPurgeService from '#services/audit_purge_service'

export default class PurgeOldAuditLogs extends BaseCommand {
  static commandName = 'audit:purge'
  static description = 'Purge audit logs older than GDPR_RETENTION_DAYS'
  static options = { startApp: true }

  async run() {
    const removed = await new AuditPurgeService().run()
    this.logger.info(`${removed} audit logs purged`)
  }
}
