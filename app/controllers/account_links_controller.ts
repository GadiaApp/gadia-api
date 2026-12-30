import type { HttpContext } from '@adonisjs/core/http'
import { NoPendingLink } from '#exceptions/provider_exceptions'
import { openProvider, signInPageUrl } from '#services/sign_in_methods/identity_providers'
import { forgetPending, readPending } from '#services/sign_in_methods/pending_link'
import ProviderClient from '#services/sign_in_methods/provider_client'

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

  async forget(ctx: HttpContext) {
    forgetPending(ctx)
    return null
  }
}
