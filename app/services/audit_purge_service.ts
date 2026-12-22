import { DateTime } from 'luxon'
import audit from '#config/audit'
import AuditLog from '#models/audit_log'

export default class AuditPurgeService {
  /**
   * Removes the logs older than the retention period, and returns how many
   */
  async run(now = DateTime.now()): Promise<number> {
    const limit = now.minus({ days: audit.gdprRetentionDays })
    const [removed] = await AuditLog.query().where('created_at', '<', limit.toJSDate()).delete()
    return Number(removed)
  }
}
