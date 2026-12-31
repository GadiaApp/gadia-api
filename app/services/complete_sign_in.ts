import type { HttpContext } from '@adonisjs/core/http'
import {
  forgetLinkToken,
  readBrowser,
  readSessionToken,
  writeCookies,
} from '#services/browser_cookies'
import { today } from '#services/calendar'
import { isDeviceUnknown } from '#services/personal_devices'
import RightsService from '#services/rights_service'
import SessionService, { entryOf, readStep } from '#services/session_service'
import type SignInService from '#services/sign_in_service'
import { describeSession } from '#services/signed_in_account'

type Opened = Awaited<ReturnType<SignInService['openSession']>>

/**
 * Gives the new session to the browser, and closes the one it had.
 */
export async function openInBrowser(ctx: HttpContext, opened: Opened) {
  const { account, session, token, deviceToken } = opened
  const former = readSessionToken(ctx)
  if (former) await new SessionService().closeToken(former)
  forgetLinkToken(ctx)

  await session.load('externalIdentity')
  const rights = await new RightsService().load(account.personId, today(), entryOf(session))
  const step = await readStep(session, rights)
  writeCookies(ctx, {
    token,
    deviceToken,
    isShared: session.isShared,
    roles: rights.strictestRoles,
    step,
  })
  const device = deviceToken ?? readBrowser(ctx, true).device
  const asksDevice = await isDeviceUnknown(session, device)
  return { account, rights, step, state: { asksDevice, isShared: session.isShared } }
}

export async function completeSignIn(ctx: HttpContext, opened: Opened) {
  const { account, rights, step, state } = await openInBrowser(ctx, opened)
  return describeSession(account, rights, step, state)
}
