import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import vine from '@vinejs/vine'
import type { Target } from '#contracts/logs'
import type { SignInStep } from '#contracts/mfa'
import { type Action, type Grant, isReadingLogged } from '#contracts/rights'
import { DisplayUnlinked } from '#exceptions/display_exceptions'
import { MfaRequired } from '#exceptions/mfa_exceptions'
import { RightMissing } from '#exceptions/rights_exceptions'
import { SignedOut, SpaceClosed } from '#exceptions/sign_in_exceptions'
import type Account from '#models/account'
import type Display from '#models/display'
import type Session from '#models/session'
import AccessLog from '#services/access_log'
import { forgetSession, readDisplayToken, readSessionToken } from '#services/browser_cookies'
import { findDisplay } from '#services/displays/linking'
import { requireProof } from '#services/recent_proof'
import type { Rights } from '#services/rights_service'
import SessionService from '#services/session_service'

/**
 * Who can use a route: anybody, those who have only typed their password
 * ("started"), those who have to set up a second step ("setup"), people who are
 * signed in, or only those who have a right. Each rule also accepts the next
 * ones. A list of rights asks for any of them. A right alone does not tell on which pupils: the route filters them with
 * "rights". A display of the school is not a person: "display" only accepts its own
 * token, which opens nothing else.
 */
export type AccessRule = 'public' | 'display' | 'started' | 'setup' | 'signed_in' | Action

/**
 * Sent by a page that reads itself again while nobody touches it
 */
const BACKGROUND_HEADER = 'x-gadia-background'

declare module '@adonisjs/core/http' {
  export interface HttpContext {
    /**
     * Who sends the request. Missing on the public routes.
     */
    signedIn: { session: Session; account: Account; rights: Rights; step: SignInStep }

    /**
     * The information display that sends the request, on its only route
     */
    display: Display

    /**
     * Tells what the route shows, and the rights that allow it. Without any
     * right, the access is logged as refused. Required on the routes that need a
     * right, and missing on the others and on those that only show the structure.
     * An export tells how many lines leave the application.
     */
    accessed: (target: Target, grants: Grant[], exportedRows?: number) => void

    /**
     * Same as "accessed", for a page that reads itself again every few seconds: one line an
     * hour is enough.
     */
    watched: (target: Target, grants: Grant[]) => void

    /**
     * Tells that the answer says nothing of anybody: no line in the log. It has
     * to be said, so that a route that only forgets "accessed" still fails.
     */
    showsNobody: () => void

    /**
     * Tells what the route changes, in the transaction of the change. It takes
     * the place of "accessed".
     */
    changed: (trx: TransactionClientContract, target: Target, grants: Grant[]) => Promise<void>
  }
}

export default class AccessMiddleware {
  constructor(private log = new AccessLog()) {}

  async handle(ctx: HttpContext, next: NextFn, rule: AccessRule | Action[]) {
    if (rule === 'public') return next()
    if (rule === 'display') {
      const display = await findDisplay(readDisplayToken(ctx))
      if (!display) throw new DisplayUnlinked()
      ctx.display = display
      return next()
    }

    ctx.signedIn = await this.findSession(ctx)
    if (rule === 'started') return next()
    const { step } = ctx.signedIn
    if (step === 'closed') throw new SpaceClosed()
    if (step !== 'done' && step !== rule) throw new MfaRequired()
    if (rule === 'setup' || rule === 'signed_in') {
      await requireProof(ctx)
      return next()
    }

    const { personId } = ctx.signedIn.account
    const actions = Array.isArray(rule) ? rule : [rule]
    const [action] = actions
    if (!actions.some((one) => ctx.signedIn.rights.can(one))) {
      const { id } = ctx.params
      const targetId = vine.helpers.isUUID(id ?? '') ? id.toLowerCase() : null
      await this.log.recordRefusal({ personId, action, target: null, targetId })
      throw new RightMissing()
    }
    await requireProof(ctx)
    return actions.some(isReadingLogged) ? this.logAccess(ctx, next, action) : next()
  }

  /**
   * The answer is only sent after the middleware: when the log cannot be
   * written, the error takes its place and nothing is shown. An error of the
   * route is already an answer here, and does not reach this code.
   */
  private async logAccess(ctx: HttpContext, next: NextFn, action: Action) {
    const { personId } = ctx.signedIn.account
    let access:
      | { target: Target; grants: Grant[]; exportedRows?: number; isWatched?: boolean }
      | undefined
    let isChangeLogged = false
    let hasNobody = false
    ctx.showsNobody = () => {
      hasNobody = true
    }
    ctx.accessed = (target, grants, exportedRows) => {
      access = { target, grants, exportedRows }
    }
    ctx.watched = (target, grants) => {
      access = { target, grants, isWatched: true }
    }
    ctx.changed = async (trx, target, grants) => {
      if (grants.length === 0)
        throw new Error(`The route ${ctx.route?.pattern} changes without a right`)
      await this.log.record(personId, target, grants, { change: trx })
      isChangeLogged = true
    }
    await next()

    if (!access) {
      if (isChangeLogged || hasNobody || ctx.response.getStatus() >= 400) return
      throw new Error(`The route ${ctx.route?.pattern} does not tell what it shows`)
    }
    const { target, grants, exportedRows, isWatched } = access
    if (isWatched && grants.length > 0) await this.log.recordWatched(personId, target, grants)
    else if (grants.length > 0) await this.log.record(personId, target, grants, { exportedRows })
    else await this.log.recordRefusal({ personId, action, target, targetId: target.id })
  }

  private async findSession(ctx: HttpContext) {
    const token = readSessionToken(ctx)
    const isUsed = !ctx.request.header(BACKGROUND_HEADER)
    const found = token ? await new SessionService().find(token, undefined, isUsed) : null
    if (found) return found

    if (token) forgetSession(ctx)
    throw new SignedOut()
  }
}
