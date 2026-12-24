import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import env from '#start/env'

/**
 * Twelve months, the longest time that the CNIL recommends
 */
const DEFAULT_DAYS = 365

export default class LogPurgeService {
  /**
   * Removes the lines older than the retention period. Returns how many.
   */
  async run(now: DateTime = DateTime.now(), days = env.get('LOG_RETENTION_DAYS') ?? DEFAULT_DAYS) {
    const limit = now.minus({ days }).toJSDate()
    const removeFrom = (table: string) => db.from(table).where('created_at', '<', limit).delete()
    return {
      securityEvents: Number(await removeFrom('security_events')),
      dataAccesses: Number(await removeFrom('data_accesses')),
    }
  }
}
