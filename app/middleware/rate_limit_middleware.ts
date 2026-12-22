import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import { throttle } from '#start/limiter'

export default class RateLimitMiddleware {
  handle(ctx: HttpContext, next: NextFn) {
    return throttle(ctx, next)
  }
}
