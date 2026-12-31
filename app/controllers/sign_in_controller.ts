import type { HttpContext } from '@adonisjs/core/http'
import { limitFailures } from '#services/address_limit'
import {
  forgetLinkToken,
  forgetSession,
  readBrowser,
  readSessionToken,
  writeCookies,
} from '#services/browser_cookies'
import { answerDevice, isDeviceUnknown } from '#services/personal_devices'
import { readSource } from '#services/request_source'
import SessionService from '#services/session_service'
import SignInService from '#services/sign_in_service'
import { describeSession } from '#services/signed_in_account'
import { completeSignIn } from '#services/complete_sign_in'
import { deviceValidator, signInValidator } from '#validators/sign_in'

export default class SignInController {
  async signIn(ctx: HttpContext) {
    const { login, password, isShared = false } = await ctx.request.validateUsing(signInValidator)
    const browser = readBrowser(ctx, isShared)
    const source = { address: ctx.request.ip(), login, device: browser.device }
    const opened = await limitFailures(source, () =>
      new SignInService().signIn({ login, password, ...browser })
    )
    return completeSignIn(ctx, opened)
  }

  async show(ctx: HttpContext) {
    const { account, rights, step, session } = ctx.signedIn
    const asksDevice = await isDeviceUnknown(session, readBrowser(ctx, true).device)
    return describeSession(account, rights, step, asksDevice)
  }

  /**
   * Remembers whether this browser is on a personal device. Only then does the session last
   * as long as one of a Gadia account.
   */
  async answerDevice(ctx: HttpContext) {
    const { isPersonal } = await ctx.request.validateUsing(deviceValidator)
    const { session, rights, step } = ctx.signedIn
    const { device } = readBrowser(ctx, true)
    const deviceToken = await answerDevice(session, device, isPersonal)
    const token = readSessionToken(ctx)!
    const roles = rights.strictestRoles
    writeCookies(ctx, { token, deviceToken, isShared: !isPersonal, roles, step })
    return null
  }

  async signOut(ctx: HttpContext) {
    const token = readSessionToken(ctx)
    if (token) await new SessionService().signOut(token, readSource(ctx))
    forgetSession(ctx)
    forgetLinkToken(ctx)
    return null
  }
}
