import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import { isHealthProbe } from '#contracts/health'
import { readDisplayToken, readSessionToken } from '#services/browser_cookies'
import { findCalendar, tokenOf } from '#services/calendars/calendar_addresses'
import { findDisplay } from '#services/displays/linking'
import SessionService from '#services/session_service'
import { throttle, throttleOwn } from '#start/limiter'

const CALENDARS = '/api/calendars/'

/**
 * Finds who has a limit of their own: a linked display that reads, a calendar,
 * because those of a whole service share an address, and somebody signed in who
 * uses the alerts. An invented token changes nothing.
 */
async function findOwnKey(ctx: HttpContext): Promise<string | null> {
  const url = ctx.request.url()
  if (url === '/api/display') {
    const display = await findDisplay(readDisplayToken(ctx))
    return display && `display_${display.id}`
  }
  if (url.startsWith(CALENDARS)) {
    const calendar = await findCalendar(tokenOf(url.slice(CALENDARS.length)))
    return calendar && `calendar_${calendar.id}`
  }
  if (url !== '/api/alerts' && !url.startsWith('/api/alerts/')) return null
  const token = readSessionToken(ctx)
  const found = token ? await new SessionService().find(token) : null
  return found && `alerts_${found.session.id}`
}

export default class RateLimitMiddleware {
  async handle(ctx: HttpContext, next: NextFn) {
    if (isHealthProbe(ctx)) return next()
    const key = await findOwnKey(ctx)
    return key ? throttleOwn(key)(ctx, next) : throttle(ctx, next)
  }
}
