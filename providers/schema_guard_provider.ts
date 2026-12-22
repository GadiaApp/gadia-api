import type { ApplicationService } from '@adonisjs/core/types'
import type { SchemaStatus } from '#services/schema_service'

export function assertSchemaIsCurrent(status: SchemaStatus): void {
  if (status === 'behind') {
    throw new Error(
      'The database is older than this version of Gadia. Run "node ace migration:run --force" to migrate it, then start again.'
    )
  }
  if (status === 'ahead') {
    throw new Error(
      'The database was used by a newer version of Gadia. Install that version, or restore the backup made before the update.'
    )
  }
}

/**
 * Refuses to open the HTTP port in production when the database does not
 * match the code.
 */
export default class SchemaGuardProvider {
  constructor(protected app: ApplicationService) {}

  async start() {
    if (!this.app.inProduction) return

    const { default: SchemaService } = await import('#services/schema_service')
    try {
      assertSchemaIsCurrent(await new SchemaService().status())
    } catch (error) {
      /**
       * An open connection would keep the process alive after the failure
       */
      const { default: db } = await import('@adonisjs/lucid/services/db')
      await db.manager.closeAll()
      throw error
    }
  }
}
