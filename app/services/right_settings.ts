import db from '@adonisjs/lucid/services/db'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import { ADJUSTABLE, type RightSetting } from '#contracts/rights'

/**
 * Rights adjusted by the school. All are off until the school decides.
 */
export default class RightSettings {
  /**
   * Any other key found in the database is ignored: it gives no right.
   */
  async enabled(client: QueryClientContract = db.connection()): Promise<Set<RightSetting>> {
    const rows = await client.from('right_settings').where('is_enabled', true).select('key')
    const keys = new Set(rows.map(({ key }) => key))
    return new Set(ADJUSTABLE.filter((key) => keys.has(key)))
  }

  async list(client?: QueryClientContract) {
    const enabled = await this.enabled(client)
    return ADJUSTABLE.map((key) => ({ key, isEnabled: enabled.has(key) }))
  }

  async set(key: RightSetting, isEnabled: boolean, client: QueryClientContract = db.connection()) {
    await client
      .table('right_settings')
      .knexQuery.insert({ key, is_enabled: isEnabled, updated_at: new Date() })
      .onConflict('key')
      .merge()
  }
}
