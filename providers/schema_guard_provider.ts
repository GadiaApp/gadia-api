import type { ApplicationService } from '@adonisjs/core/types'

/**
 * Refuses to open the HTTP port in production when the database does not
 * match the code.
 */
export default class SchemaGuardProvider {
  constructor(protected app: ApplicationService) {}

  async start() {
    if (!this.app.inProduction) return

    const { default: SchemaService } = await import('#services/schema_service')
    await new SchemaService().assertCurrent()
  }
}
