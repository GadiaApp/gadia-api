import limiter from '@adonisjs/limiter/services/main'
import { TooManyAttempts, WrongCode, WrongCredentials } from '#exceptions/sign_in_exceptions'
import { rateLimitKey } from '#services/client_address'
import KnownDevices from '#services/known_devices'
import { normalizeLogin } from '#services/login_name'

interface Source {
  address: string
  login: string
  device: string | null
}

const FAILURES = { requests: 300, duration: '15 mins' }

export const failureKey = (address: string) => `sign_in_${rateLimitKey(address)}`

/**
 * Limits those who try many accounts from the same address. Only wrong
 * passwords and codes count, because a whole school shares an address. The
 * devices already used by the account still pass: a pupil cannot keep the
 * school from signing in.
 */
export async function limitFailures<Result>(
  { address, login, device }: Source,
  attempt: () => Promise<Result>
): Promise<Result> {
  const failures = limiter.use(FAILURES)
  const key = failureKey(address)
  if (await failures.isBlocked(key)) {
    const isKnown = await new KnownDevices().isKnown(normalizeLogin(login), device)
    if (!isKnown) throw new TooManyAttempts(await failures.availableIn(key))
  }

  try {
    return await attempt()
  } catch (error) {
    const isGuess = error instanceof WrongCredentials || error instanceof WrongCode
    if (isGuess) await failures.increment(key)
    throw error
  }
}
