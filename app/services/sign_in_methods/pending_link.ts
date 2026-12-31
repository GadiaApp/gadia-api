import type { HttpContext } from '@adonisjs/core/http'
import encryption from '@adonisjs/core/services/encryption'
import { LINK_LIFETIME } from '#contracts/sign_in'
import { forgetLinkToken, readLinkToken, writeLinkToken } from '#services/browser_cookies'
import type { Outsider } from '#services/sign_in_methods/provider_client'

/**
 * Somebody whom a provider knows, and Gadia does not yet
 */
export interface PendingLink extends Outsider {
  providerId: string

  /**
   * Page to open once the account is linked
   */
  returnTo: string
}

const PURPOSE = 'pending-link'

/**
 * Keeps this person in their browser only, sealed: their name must not be written in
 * the database, and they may never link anything.
 */
export function keepPending(ctx: HttpContext, link: PendingLink) {
  const expiresIn = `${LINK_LIFETIME.minutes}m`
  writeLinkToken(ctx, encryption.encrypt(link, { purpose: PURPOSE, expiresIn }))
}

/**
 * Null when nobody waits, or for too long
 */
export function readPending(ctx: HttpContext): PendingLink | null {
  const token = readLinkToken(ctx)
  return token ? encryption.decrypt<PendingLink>(token, PURPOSE) : null
}

export const forgetPending = forgetLinkToken
