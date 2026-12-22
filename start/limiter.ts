/*
|--------------------------------------------------------------------------
| Define HTTP limiters
|--------------------------------------------------------------------------
|
| The "limiter.define" method creates an HTTP middleware to apply rate
| limits on a route or a group of routes. Feel free to define as many
| throttle middleware as needed.
|
*/

import { rateLimitKey } from '#services/client_address'
import env from '#start/env'
import limiter from '@adonisjs/limiter/services/main'

/**
 * Counted by address. A whole school often shares a single public address,
 * hence a high limit.
 */
export const throttle = limiter.define('global', ({ request }) => {
  return limiter
    .allowRequests(env.get('RATE_GLOBAL_POINTS', 3000))
    .every(env.get('RATE_GLOBAL_DURATION', 60))
    .usingKey(`ip_${rateLimitKey(request.ip())}`)
})
