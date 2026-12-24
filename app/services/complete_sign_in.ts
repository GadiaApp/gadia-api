import type { HttpContext } from '@adonisjs/core/http'
import { readSessionToken, writeCookies } from '#services/browser_cookies'
import { today } from '#services/calendar'
import RightsService from '#services/rights_service'
import SessionService from '#services/session_service'
import type SignInService from '#services/sign_in_service'
import { describeAccount } from '#services/signed_in_account'

type Opened = Awaited<ReturnType<SignInService['openSession']>>

/**
 * Gives the new session to the browser, and closes the one it had.
 */
export async function completeSignIn(ctx: HttpContext, opened: Opened) {
  const { account, session, token, deviceToken } = opened
  const former = readSessionToken(ctx)
  if (former) await new SessionService().closeToken(former)

  const rights = await new RightsService().load(account.personId, today())
  writeCookies(ctx, {
    token,
    deviceToken,
    isShared: session.isShared,
    roles: rights.strictestRoles,
  })
  return describeAccount(account, rights.roles)
}
