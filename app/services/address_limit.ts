import limiter from '@adonisjs/limiter/services/main'
import { TooManyAttempts, WrongCode, WrongCredentials } from '#exceptions/sign_in_exceptions'
import { WrongSecondStep } from '#exceptions/mfa_exceptions'
import { WrongLinkProof } from '#exceptions/provider_exceptions'
import { rateLimitKey } from '#services/client_address'
import KnownDevices from '#services/known_devices'
import { normalizeLogin } from '#services/login_name'

interface Source {
  address: string
  login: string
  device: string | null
}

const GUESSES = [WrongCredentials, WrongCode, WrongSecondStep, WrongLinkProof]
const LINKS = { requests: 100, duration: '15 mins' }
const STARTS = { requests: 3000, duration: '15 mins' }
const REFUSALS = { requests: 300, duration: '15 mins' }
const FAILURES = { requests: 300, duration: '15 mins' }

export const failureKey = (address: string) => `sign_in_${rateLimitKey(address)}`

/**
 * Limits those who try many accounts from the same address. Only wrong
 * passwords and codes count, because a whole school shares an address. The
 * devices already used by the account still pass: a pupil cannot keep the
 * school from signing in.
 *
 * An attempt is counted first, and given back unless it was a wrong guess: many
 * attempts at the same time would otherwise all pass.
 */
export async function limitFailures<Result>(
  { address, login, device }: Source,
  attempt: () => Promise<Result>
): Promise<Result> {
  const failures = limiter.use(FAILURES)
  const key = failureKey(address)
  const { consumed, limit } = await failures.increment(key)
  if (consumed > limit) {
    const isKnown = await new KnownDevices().isKnown(normalizeLogin(login), device)
    if (!isKnown) {
      const retryAfter = await failures.availableIn(key)
      await failures.decrement(key)
      throw new TooManyAttempts(retryAfter)
    }
  }

  let isGuess = false
  try {
    return await attempt()
  } catch (error) {
    isGuess = GUESSES.some((kind) => error instanceof kind)
    throw error
  } finally {
    if (!isGuess) await failures.decrement(key)
  }
}

/**
 * Limits the requests of a link from the same address. The browsers already
 * used by the account still pass: a pupil cannot block the whole school.
 */
export async function limitLinks({ address, login, device }: Source) {
  const links = limiter.use(LINKS)
  const key = `password_link_${rateLimitKey(address)}`
  const { consumed, limit } = await links.increment(key)
  if (consumed <= limit) return
  const isKnown = await new KnownDevices().isKnown(normalizeLogin(login), device)
  if (!isKnown) throw new TooManyAttempts(await links.availableIn(key))
}

/**
 * Counts those who leave for a provider from the same address, and tells whether they
 * can. A whole school may do it in the same minutes.
 */
export async function countStart(address: string): Promise<boolean> {
  const { consumed, limit } = await limiter
    .use(STARTS)
    .increment(`provider_start_${rateLimitKey(address)}`)
  return consumed <= limit
}

/**
 * Keeps an address from sending false codes to a provider in the name of the school,
 * that it could then block. Only the refusals count. Returns null beyond the limit.
 */
export async function limitRefusals<Result>(
  address: string,
  attempt: () => Promise<Result>,
  isRefusal: (result: Result) => boolean
): Promise<Result | null> {
  const refusals = limiter.use(REFUSALS)
  const key = `provider_refusal_${rateLimitKey(address)}`
  const { consumed, limit } = await refusals.increment(key)
  if (consumed > limit) {
    await refusals.decrement(key)
    return null
  }
  let isRefused = false
  try {
    const result = await attempt()
    isRefused = isRefusal(result)
    return result
  } finally {
    if (!isRefused) await refusals.decrement(key)
  }
}
