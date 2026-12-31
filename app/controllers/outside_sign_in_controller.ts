import type { HttpContext } from '@adonisjs/core/http'
import vine from '@vinejs/vine'
import type { SignInStep } from '#contracts/mfa'
import {
  NoticeRefused,
  ProviderRefused,
  ProviderUnreachable,
} from '#exceptions/provider_exceptions'
import { countStart, limitRefusals } from '#services/address_limit'
import { readBrowser, readEntryToken, writeEntryToken } from '#services/browser_cookies'
import { openInBrowser } from '#services/complete_sign_in'
import { newToken } from '#services/secret'
import { readCurrent } from '#services/current_session'
import { openProvider, returnUrlOf } from '#services/sign_in_methods/identity_providers'
import { openFromOutside, type OutsideProblem } from '#services/sign_in_methods/outside_sign_in'
import { keepPending } from '#services/sign_in_methods/pending_link'
import { hearSignOut } from '#services/sign_in_methods/provider_notices'
import ProviderClient, {
  type Outsider,
  type ProviderAccess,
} from '#services/sign_in_methods/provider_client'
import {
  keepRequest,
  readReturnAddress,
  useRequest,
} from '#services/sign_in_methods/sign_in_requests'

/**
 * What the sign-in page explains, in its address
 */
type Problem =
  | 'ent-injoignable'
  | 'ent-refuse'
  | 'ent-demande-expiree'
  | 'ent-compte-indisponible'
  | 'ent-autre-compte'
  | 'trop-essais'
  | 'espace-ferme'

const PROBLEMS: Record<Exclude<OutsideProblem, 'unlinked'>, Problem> = {
  unavailable: 'ent-compte-indisponible',
  somebody_else: 'ent-autre-compte',
}

const LONGEST_NOTICE = 10_000

const signInPage = (problem: Problem) => `/connexion?probleme=${problem}`

function nextPage(step: SignInStep, returnTo: string): string {
  if (step === 'done') return returnTo
  if (step === 'closed') return signInPage('espace-ferme')
  const page = step === 'code' ? '/verification' : '/double-authentification'
  return returnTo === '/' ? page : `${page}?${new URLSearchParams({ retour: returnTo })}`
}

const findProvider = async (id: unknown): Promise<ProviderAccess | null> =>
  vine.helpers.isUUID(String(id)) ? openProvider(String(id)) : null

/**
 * Lets people come in from an identity provider. The browser opens both addresses by
 * itself: they always lead to a page of Gadia, and never say more than the kind of
 * problem.
 */
export default class OutsideSignInController {
  async start(ctx: HttpContext) {
    const provider = await findProvider(ctx.params.id)
    if (!provider) return this.leadTo(ctx, signInPage('ent-injoignable'))

    if (!(await countStart(ctx.request.ip()))) {
      return this.leadTo(ctx, signInPage('trop-essais'))
    }
    const state = newToken()
    const browser = readEntryToken(ctx) ?? newToken()
    try {
      const url = await new ProviderClient(provider).startUrl(state, returnUrlOf(provider.id))
      const returnTo = readReturnAddress(ctx.request.input('returnTo'))
      await keepRequest({ state, providerId: provider.id, browser }, returnTo)
      writeEntryToken(ctx, browser)
      return this.leadTo(ctx, url)
    } catch (error) {
      if (!(error instanceof ProviderUnreachable)) throw error
      return this.leadTo(ctx, signInPage('ent-injoignable'))
    }
  }

  async finish(ctx: HttpContext) {
    return this.leadTo(ctx, await this.open(ctx))
  }

  /**
   * Called by the provider itself, without any browser. The standard names the field.
   */
  async hearSignOut({ request, params }: HttpContext) {
    const token: unknown = request.input('logout_token')
    const isReadable = typeof token === 'string' && token.length <= LONGEST_NOTICE
    const provider = await findProvider(params.id)
    if (!provider || !isReadable) throw new NoticeRefused()
    await hearSignOut(provider, token, request.ip())
    return null
  }

  /**
   * Opens the session, and returns the next page. The request is used before the
   * provider is asked anything.
   */
  private async open(ctx: HttpContext): Promise<string> {
    const provider = await findProvider(ctx.params.id)
    if (!provider) return signInPage('ent-injoignable')

    const current = await readCurrent(ctx)
    const state = String(ctx.request.input('state') ?? '')
    const browser = readEntryToken(ctx)
    const returnTo = browser && (await useRequest({ state, providerId: provider.id, browser }))
    if (!returnTo) {
      const isGoingBack = current?.session.externalIdentity?.providerId === provider.id
      return isGoingBack ? '/' : signInPage('ent-demande-expiree')
    }

    const outsider = await limitRefusals(
      ctx.request.ip(),
      () => this.identify(ctx, provider, state),
      (found) => found === 'ent-refuse'
    )
    if (outsider === null) return signInPage('trop-essais')
    if (typeof outsider === 'string') return signInPage(outsider)
    const opened = await openFromOutside(provider, outsider, readBrowser(ctx, true), current)
    if (opened === 'kept') return returnTo
    if (opened === 'unlinked') {
      keepPending(ctx, { ...outsider, providerId: provider.id, returnTo })
      return '/relier'
    }
    if (typeof opened === 'string') return signInPage(PROBLEMS[opened])
    const { step } = await openInBrowser(ctx, opened)
    return nextPage(step, returnTo)
  }

  /**
   * The address is the one given to the provider, whatever name the request came with.
   */
  private async identify(
    { request }: HttpContext,
    provider: ProviderAccess,
    state: string
  ): Promise<Outsider | Problem> {
    const url = new URL(returnUrlOf(provider.id))
    url.search = request.parsedUrl.query ?? ''
    try {
      return await new ProviderClient(provider).finish(url, state)
    } catch (error) {
      if (error instanceof ProviderUnreachable) return 'ent-injoignable'
      if (error instanceof ProviderRefused) return 'ent-refuse'
      throw error
    }
  }

  private leadTo({ response }: HttpContext, address: string) {
    response.redirect().toPath(address)
  }
}
