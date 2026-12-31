import type { HttpContext } from '@adonisjs/core/http'
import { readSessionToken } from '#services/browser_cookies'
import SessionService from '#services/session_service'

export type CurrentSession = NonNullable<Awaited<ReturnType<SessionService['find']>>>

/**
 * Finds who is signed in, on a route that is open to everybody. A session that waits for a
 * code is nobody yet.
 */
export async function readCurrent(ctx: HttpContext): Promise<CurrentSession | null> {
  const token = readSessionToken(ctx)
  const found = token ? await new SessionService().find(token, undefined, false) : null
  return found?.step === 'code' ? null : found
}
