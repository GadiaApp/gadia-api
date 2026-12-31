import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import { limitFailures } from '#services/address_limit'
import { forgetSession, readBrowser } from '#services/browser_cookies'
import { completeSignIn } from '#services/complete_sign_in'
import { readCurrent } from '#services/current_session'
import { NoPendingLink } from '#exceptions/provider_exceptions'
import Account from '#models/account'
import ExternalIdentity from '#models/external_identity'
import { readAuthor } from '#services/managed_change'
import { refuseOldProof } from '#services/recent_proof'
import { describeSession } from '#services/signed_in_account'
import AccountLinks, {
  listLinks,
  listProvidersFor,
  unlink,
} from '#services/sign_in_methods/account_links'
import { openProvider, signInPageUrl } from '#services/sign_in_methods/identity_providers'
import { canHavePassword } from '#services/sign_in_methods/password_rule'
import { forgetPending, readPending } from '#services/sign_in_methods/pending_link'
import ProviderClient from '#services/sign_in_methods/provider_client'
import { idValidator } from '#validators/id'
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
      returnTo: pending.returnTo,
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
    if (opened !== 'kept') return completeSignIn(ctx, opened)
    forgetPending(ctx)
    const { account, rights, step, session } = current!
    return describeSession(account, rights, step, session, false)
  }

  async index({ signedIn }: HttpContext) {
    const { account, rights } = signedIn
    return {
      links: await listLinks(account, rights.day),
      providers: await listProvidersFor(account.personId, rights.day),
      hasPassword: account.passwordHash !== null,
      canHavePassword: await canHavePassword(account.personId, rights.day),
    }
  }

  /**
   * Without a password, the last link is grave: whoever finds a session left open would lock
   * the person out.
   */
  async remove(ctx: HttpContext) {
    const { params } = await ctx.request.validateUsing(idValidator)
    const { account, session } = ctx.signedIn
    await db.transaction(async (trx) => {
      const lock = Account.query({ client: trx }).where('id', account.id).forUpdate()
      const locked = await lock.firstOrFail()
      const links = await ExternalIdentity.query({ client: trx }).where('accountId', locked.id)
      const isLast = links.length === 1 && links[0].id === params.id
      if (isLast && locked.passwordHash === null) await refuseOldProof(ctx, trx)
      await unlink(locked, params.id, readAuthor(ctx), trx)
    })
    if (session.externalIdentityId === params.id) forgetSession(ctx)
    return null
  }

  async forget(ctx: HttpContext) {
    forgetPending(ctx)
    return null
  }
}
