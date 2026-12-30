import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import { REQUEST_LIFETIME } from '#contracts/sign_in'
import { hashToken } from '#services/secret'

const ENTRANCES =
  'connexion|activation|mot-de-passe-oublie|verification|double-authentification|relier|appareil'
const IS_ENTRANCE = new RegExp(`^/(${ENTRANCES})([/?#]|$)`)
const IS_INSIDE = /^\/(?![/\\]|api([/?#]|$))[^\\\p{Cc}]*$/u
const LONGEST_ADDRESS = 500

/**
 * Keeps an address only when it is a page of Gadia for people who are signed in:
 * anybody can write it in a link.
 */
export function readReturnAddress(typed: unknown): string {
  if (typeof typed !== 'string' || typed.length > LONGEST_ADDRESS) return '/'
  return IS_INSIDE.test(typed) && !IS_ENTRANCE.test(typed) ? typed : '/'
}

interface SignInRequest {
  state: string
  providerId: string

  /**
   * Token of the browser that asks
   */
  browser: string
}

/**
 * Remembers who left for a provider. Only the fingerprints are kept. The requests that
 * are over leave at the same time: nobody can fill the table until the night.
 */
export async function keepRequest({ state, providerId, browser }: SignInRequest, returnTo: string) {
  const now = DateTime.now()
  await db.from('sign_in_requests').where('expires_at', '<=', now.toJSDate()).delete()
  await db.table('sign_in_requests').insert({
    state_hash: hashToken(state),
    provider_id: providerId,
    browser_hash: hashToken(browser),
    return_to: returnTo,
    expires_at: now.plus(REQUEST_LIFETIME).toJSDate(),
  })
}

/**
 * Uses a request, once: of two returns at the same time, a single one finds it.
 * Returns the page to open next, or null.
 */
export async function useRequest(request: SignInRequest): Promise<string | null> {
  const { state, providerId, browser } = request
  const found = await db
    .from('sign_in_requests')
    .where({
      state_hash: hashToken(state),
      provider_id: providerId,
      browser_hash: hashToken(browser),
    })
    .where('expires_at', '>', DateTime.now().toJSDate())
    .delete('return_to')
  const [row] = found as unknown as (string | { return_to: string })[]
  if (row === undefined) return null
  return typeof row === 'string' ? row : row.return_to
}
