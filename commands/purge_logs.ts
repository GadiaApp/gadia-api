import { BaseCommand } from '@adonisjs/core/ace'
import LogPurgeService from '#services/log_purge_service'

export default class PurgeLogs extends BaseCommand {
  static commandName = 'logs:purge'
  static description = 'Purge the logs older than LOG_RETENTION_DAYS'
  static options = { startApp: true }

  async run() {
    const { securityEvents, dataAccesses } = await new LogPurgeService().run()
    this.logger.info(`${securityEvents} security events and ${dataAccesses} data accesses purged`)
  }
}
