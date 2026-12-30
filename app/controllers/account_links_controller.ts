import type { HttpContext } from '@adonisjs/core/http'
import { limitFailures } from '#services/address_limit'
import { readBrowser } from '#services/browser_cookies'
import { completeSignIn } from '#services/complete_sign_in'
import { readCurrent } from '#services/current_session'
import { NoPendingLink } from '#exceptions/provider_exceptions'
import AccountLinks from '#services/sign_in_methods/account_links'
import { openProvider, signInPageUrl } from '#services/sign_in_methods/identity_providers'
import { forgetPending, readPending } from '#services/sign_in_methods/pending_link'
import ProviderClient from '#services/sign_in_methods/provider_client'
import { linkValidator } from '#validators/sign_in'

/**
 * Links between an account and the people whom a provider knows
 */
export default class AccountLinksController {
  /**
   * Tells who the provider says is there, and how to come back as somebody else
   */
  async showPending(ctx: HttpContext) {
    const pending = readPending(ctx)
    const provider = pending && (await openProvider(pending.providerId))
    if (!pending || !provider) throw new NoPendingLink()
    const { id, name } = provider
    return {
      provider: { id, name },
      shownName: pending.shownName,
      signOutUrl: await new ProviderClient(provider).signOutUrl(signInPageUrl()),
    }
  }

  /**
   * Links the account of a login to the person who waits, and signs them in.
   */
  async link(ctx: HttpContext) {
    const proof = await ctx.request.validateUsing(linkValidator)
    const pending = readPending(ctx)
    if (!pending) throw new NoPendingLink()
    const browser = readBrowser(ctx, true)
    const current = await readCurrent(ctx)
    const source = { address: ctx.request.ip(), login: proof.login, device: browser.device }
    const opened = await limitFailures(source, () =>
      new AccountLinks().link(pending, proof, browser, current)
    )
    return completeSignIn(ctx, opened)
  }

  async forget(ctx: HttpContext) {
    forgetPending(ctx)
    return null
  }
}
