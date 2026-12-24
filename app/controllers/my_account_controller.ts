import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { forgetSession } from '#services/browser_cookies'
import LogReader from '#services/log_reader'
import { readSource } from '#services/request_source'
import SecurityLog from '#services/security_log'
import SessionService from '#services/session_service'
import SignInService from '#services/sign_in_service'
import { idValidator } from '#validators/id'
import { ownEventsValidator } from '#validators/logs'
import { passwordChangeValidator } from '#validators/sign_in'

async function closeAndLog(
  ctx: HttpContext,
  close: (trx: TransactionClientContract) => Promise<void>
) {
  const { personId } = ctx.signedIn.account
  const author = { actorId: personId, source: readSource(ctx) }
  await db.transaction(async (trx) => {
    await close(trx)
    await new SecurityLog().record({ kind: 'sessions_closed', personId, ...author }, trx)
  })
}

export default class MyAccountController {
  async changePassword(ctx: HttpContext) {
    const passwords = await ctx.request.validateUsing(passwordChangeValidator)
    const { account, session } = ctx.signedIn
    await new SignInService().changePassword({
      accountId: account.id,
      sessionId: session.id,
      ...passwords,
      source: readSource(ctx),
    })
    return null
  }

  async listSessions({ signedIn }: HttpContext) {
    const sessions = await new SessionService().list(signedIn.account.id)
    return sessions.map(({ id, userAgent, isShared, createdAt, lastSeenAt }) => ({
      id,
      userAgent,
      isShared,
      createdAt: createdAt.toUTC().toISO()!,
      lastSeenAt: lastSeenAt.toUTC().toISO()!,
      isCurrent: id === signedIn.session.id,
    }))
  }

  async listEvents({ request, signedIn }: HttpContext) {
    const { before } = await request.validateUsing(ownEventsValidator)
    return new LogReader().own(signedIn.account.personId, before)
  }

  async closeSession(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    const { account, session } = ctx.signedIn
    await closeAndLog(ctx, (trx) => new SessionService().close(account.id, params.id, trx))
    if (params.id === session.id) forgetSession(ctx)
    return null
  }

  async closeOtherSessions(ctx: HttpContext) {
    const { account, session } = ctx.signedIn
    await closeAndLog(ctx, (trx) => new SessionService().closeAll(account.id, session.id, trx))
    return null
  }
}
