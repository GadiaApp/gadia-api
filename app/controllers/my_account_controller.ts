import type { HttpContext } from '@adonisjs/core/http'
import { forgetSession } from '#services/browser_cookies'
import SessionService from '#services/session_service'
import SignInService from '#services/sign_in_service'
import { idValidator } from '#validators/id'
import { passwordChangeValidator } from '#validators/sign_in'

export default class MyAccountController {
  async changePassword({ request, signedIn }: HttpContext) {
    const passwords = await request.validateUsing(passwordChangeValidator)
    const { account, session } = signedIn
    await new SignInService().changePassword({
      accountId: account.id,
      sessionId: session.id,
      ...passwords,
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

  async closeSession(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    const { account, session } = ctx.signedIn
    await new SessionService().close(account.id, params.id)
    if (params.id === session.id) forgetSession(ctx)
    return null
  }

  async closeOtherSessions({ signedIn }: HttpContext) {
    await new SessionService().closeAll(signedIn.account.id, signedIn.session.id)
    return null
  }
}
