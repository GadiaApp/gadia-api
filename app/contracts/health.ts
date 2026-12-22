import type { HttpContext } from '@adonisjs/core/http'

export const HEALTH_PATHS = { live: '/api/health/live', ready: '/api/health/ready' }

/**
 * Probes run every few seconds: they are neither audited nor rate limited
 */
export function isHealthProbe({ request }: HttpContext) {
  /**
   * The router ignores a trailing slash, so it is ignored here too
   */
  return Object.values(HEALTH_PATHS).includes(request.url().replace(/\/$/, ''))
}
