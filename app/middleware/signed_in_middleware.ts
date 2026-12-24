import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import { SignedOut } from '#exceptions/sign_in_exceptions'
import type Account from '#models/account'
import type Session from '#models/session'
import { forgetSession, readSessionToken } from '#services/browser_cookies'
import type { Rights } from '#services/rights_service'
import SessionService from '#services/session_service'

declare module '@adonisjs/core/http' {
  export interface HttpContext {
    /**
     * Who sends the request. Only on the routes for signed in people.
     */
    signedIn: { session: Session; account: Account; rights: Rights }
  }
}

export default class SignedInMiddleware {
  async handle(ctx: HttpContext, next: NextFn) {
    const token = readSessionToken(ctx)
    const found = token ? await new SessionService().find(token) : null
    if (!found) {
      if (token) forgetSession(ctx)
      throw new SignedOut()
    }
    ctx.signedIn = found
    return next()
  }
}
