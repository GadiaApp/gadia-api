import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import { isHealthProbe } from '#contracts/health'
import { throttle } from '#start/limiter'

export default class RateLimitMiddleware {
  handle(ctx: HttpContext, next: NextFn) {
    if (isHealthProbe(ctx)) return next()
    return throttle(ctx, next)
  }
}
