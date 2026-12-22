import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { withDeadline } from '#services/deadline'
import SchemaService, { type SchemaStatus } from '#services/schema_service'

const TIMEOUT_MS = 2000

/**
 * Check in progress, shared by simultaneous probes so that they never pile
 * up on the database. It always ends: the timeout is part of it.
 */
let running: Promise<SchemaStatus> | undefined

@inject()
export default class HealthController {
  constructor(private schemaService: SchemaService) {}

  live() {
    return { status: 'ok' }
  }

  async ready({ logger, request, response }: HttpContext) {
    let schema: SchemaStatus | 'unknown' = 'unknown'
    try {
      schema = await this.checkSchema()
    } catch (error) {
      logger.warn({ err: error }, 'Readiness check failed')
    }

    const data = { database: schema === 'unknown' ? 'unavailable' : 'ok', schema }
    if (schema === 'current') return data

    return response.status(503).send({ success: false, requestId: request.id(), data })
  }

  private checkSchema() {
    running ??= withDeadline(this.schemaService.status(), TIMEOUT_MS, 'database').finally(() => {
      running = undefined
    })
    return running
  }
}
