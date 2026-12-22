import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import { isHealthProbe } from '#contracts/health'
import AuditService from '#services/audit_service'

export default class AuditMiddleware {
  async handle(ctx: HttpContext, next: NextFn) {
    if (isHealthProbe(ctx)) return next()

    const start = Date.now()
    await next()
    const duration = Date.now() - start

    const { user, authMethod, request, route, response } = ctx
    const userId = user?.id || null
    const meta = {
      method: request.method(),
      url: request.url(),
      route: route?.name || null,
      query: request.qs(),
      ip: request.ip(),
      ua: request.header('user-agent') || null,
      status: response.response.statusCode || response.getStatus(),
      duration: duration,
      authMethod,
    }

    await AuditService.record({
      userId,
      action: `${request.method()}: ${route?.name || request.url()}`,
      ressourceType: route?.name || null,
      ressourceId: null,
      meta: meta,
      sensitive: false,
    })
  }
}
