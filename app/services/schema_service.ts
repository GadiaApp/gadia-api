import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import { MigrationRunner } from '@adonisjs/lucid/migration'
import { withDeadline } from '#services/deadline'

export type SchemaStatus = 'current' | 'behind' | 'ahead'

export function assertSchemaIsCurrent(status: SchemaStatus): void {
  if (status === 'behind') {
    throw new Error(
      'The database is older than this version of Gadia. Run "migrate" with the Gadia image, or "node ace migration:run --force" from the sources, then start again.'
    )
  }
  if (status === 'ahead') {
    throw new Error(
      'The database was used by a newer version of Gadia. Install that version, or restore the backup made before the update.'
    )
  }
}

/**
 * Compares the migrations shipped with the code to those applied to the
 * database.
 */
export default class SchemaService {
  /**
   * Default connection when empty
   */
  connectionName?: string

  /**
   * AdonisJS calls "corrupt" a migration that is applied to the database but
   * unknown to the code.
   */
  async status(): Promise<SchemaStatus> {
    const runner = new MigrationRunner(db, app, {
      direction: 'up',
      connectionName: this.connectionName,
    })
    const migrations = await runner.getList()
    const statuses = new Set(migrations.map(({ status }) => status))

    if (statuses.has('corrupt')) return 'ahead'
    return statuses.has('pending') ? 'behind' : 'current'
  }

  /**
   * Throws when the code must not run on this database
   */
  async assertCurrent(timeoutMs = 10_000): Promise<void> {
    assertSchemaIsCurrent(await withDeadline(this.status(), timeoutMs, 'database'))
  }
}
