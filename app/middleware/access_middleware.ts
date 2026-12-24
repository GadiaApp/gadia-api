import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import type { Action } from '#contracts/rights'
import { RightMissing } from '#exceptions/rights_exceptions'
import { SignedOut } from '#exceptions/sign_in_exceptions'
import type Account from '#models/account'
import type Session from '#models/session'
import { forgetSession, readSessionToken } from '#services/browser_cookies'
import type { Rights } from '#services/rights_service'
import SessionService from '#services/session_service'

/**
 * Who can use a route: anybody, people who are signed in, or only those who
 * have a right. A right alone does not tell on which pupils: the route filters
 * them with "rights".
 */
export type AccessRule = 'public' | 'signed_in' | Action

declare module '@adonisjs/core/http' {
  export interface HttpContext {
    /**
     * Who sends the request. Missing on the public routes.
     */
    signedIn: { session: Session; account: Account; rights: Rights }
  }
}

export default class AccessMiddleware {
  async handle(ctx: HttpContext, next: NextFn, rule: AccessRule) {
    if (rule === 'public') return next()

    ctx.signedIn = await this.findSession(ctx)
    if (rule !== 'signed_in' && !ctx.signedIn.rights.can(rule)) throw new RightMissing()
    return next()
  }

  private async findSession(ctx: HttpContext) {
    const token = readSessionToken(ctx)
    const found = token ? await new SessionService().find(token) : null
    if (found) return found

    if (token) forgetSession(ctx)
    throw new SignedOut()
  }
}
