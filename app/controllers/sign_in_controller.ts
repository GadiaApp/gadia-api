import type { HttpContext } from '@adonisjs/core/http'
import { limitFailures } from '#services/address_limit'
import {
  forgetLinkToken,
  forgetSession,
  readBrowser,
  readSessionToken,
} from '#services/browser_cookies'
import { readSource } from '#services/request_source'
import SessionService from '#services/session_service'
import SignInService from '#services/sign_in_service'
import { describeSession } from '#services/signed_in_account'
import { completeSignIn } from '#services/complete_sign_in'
import { signInValidator } from '#validators/sign_in'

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

  async show({ signedIn }: HttpContext) {
    return describeSession(signedIn.account, signedIn.rights, signedIn.step)
  }

  async signOut(ctx: HttpContext) {
    const token = readSessionToken(ctx)
    if (token) await new SessionService().signOut(token, readSource(ctx))
    forgetSession(ctx)
    forgetLinkToken(ctx)
    return null
  }
}
