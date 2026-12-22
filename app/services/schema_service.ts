import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import { MigrationRunner } from '@adonisjs/lucid/migration'

export type SchemaStatus = 'current' | 'behind' | 'ahead'

/**
 * Compares the migrations shipped with the code to those applied to the
 * database.
 */
export default class SchemaService {
  /**
   * Default connection when empty
   */
  connectionName?: string

  async status(): Promise<SchemaStatus> {
    const runner = new MigrationRunner(db, app, {
      direction: 'up',
      connectionName: this.connectionName,
    })
    const migrations = await runner.getList()
    const statuses = new Set(migrations.map(({ status }) => status))

    /**
     * "corrupt" means applied to the database but unknown to the code
     */
    if (statuses.has('corrupt')) return 'ahead'
    return statuses.has('pending') ? 'behind' : 'current'
  }
}
