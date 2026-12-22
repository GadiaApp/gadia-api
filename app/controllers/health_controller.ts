import { inject } from '@adonisjs/core'
import logger from '@adonisjs/core/services/logger'
import type { HttpContext } from '@adonisjs/core/http'
import { withDeadline } from '#services/deadline'
import FileService from '#services/file_service'
import SchemaService, { type SchemaStatus } from '#services/schema_service'

const TIMEOUT_MS = 2000

interface Readiness {
  database: 'ok' | 'unavailable'
  schema: SchemaStatus | 'unknown'
  storage: 'ok' | 'unavailable'
}

/**
 * Check in progress, shared by simultaneous probes so that they never pile
 * up on the database. It always ends: each part has a time limit.
 */
let running: Promise<Readiness> | undefined

@inject()
export default class HealthController {
  constructor(
    private schemaService: SchemaService,
    private fileService: FileService
  ) {}

  live() {
    return { status: 'ok' }
  }

  async ready({ request, response }: HttpContext) {
    running ??= this.check().finally(() => {
      running = undefined
    })
    const data = await running
    if (data.schema === 'current' && data.storage === 'ok') return data

    return response.status(503).send({ success: false, requestId: request.id(), data })
  }

  private async check(): Promise<Readiness> {
    const [schema, storage] = await Promise.all([
      this.attempt(this.schemaService.status(), 'database'),
      this.attempt(
        this.fileService.check().then(() => 'ok' as const),
        'storage'
      ),
    ])
    return {
      database: schema ? 'ok' : 'unavailable',
      schema: schema ?? 'unknown',
      storage: storage ?? 'unavailable',
    }
  }

  private async attempt<T>(work: Promise<T>, what: string): Promise<T | undefined> {
    try {
      return await withDeadline(work, TIMEOUT_MS, what)
    } catch (error) {
      logger.warn({ err: error }, `Readiness check failed: ${what}`)
      return undefined
    }
  }
}
