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
import { openProvider, signInPageUrl } from '#services/sign_in_methods/identity_providers'
import ProviderClient from '#services/sign_in_methods/provider_client'
import SignInService from '#services/sign_in_service'
import { describeSession } from '#services/signed_in_account'
import { completeSignIn } from '#services/complete_sign_in'
import { deviceValidator, signInValidator, signOutValidator } from '#validators/sign_in'

/**
 * Tells how to leave the provider too. Without it, the next person on the computer would come
 * back in with one click. No address means that the provider does not answer.
 */
async function describeExit(providerId: string) {
  const provider = await openProvider(providerId)
  if (!provider) return null
  const signOutUrl = await new ProviderClient(provider).signOutUrl(signInPageUrl())
  return { name: provider.name, signOutUrl }
}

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
    return describeSession(account, rights, step, session, asksDevice)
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

  /**
   * The session is closed first: a provider that does not answer keeps nobody in. With
   * "openedAt", only that session is closed: a page that ends a forgotten one must not touch
   * whoever has just come in.
   */
  async signOut(ctx: HttpContext) {
    const { openedAt } = await ctx.request.validateUsing(signOutValidator)
    const token = readSessionToken(ctx)
    const service = new SessionService()
    const closed = token ? await service.signOut(token, readSource(ctx), openedAt) : null
    if (closed === 'other') return { provider: null }
    const providerId = closed?.providerId ?? null
    forgetSession(ctx)
    if (!openedAt) forgetLinkToken(ctx)
    return { provider: providerId && (await describeExit(providerId)) }
  }
}
