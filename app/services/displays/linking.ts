import { DateTime } from 'luxon'
import limiter from '@adonisjs/limiter/services/main'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { CODE_LIFETIME, MOST_PENDING_CODES, type DisplayKind } from '#contracts/displays'
import { DisplayCodeRefused, DisplayLinked } from '#exceptions/display_exceptions'
import { TooManyAttempts } from '#exceptions/sign_in_exceptions'
import Display from '#models/display'
import DisplayRequest from '#models/display_request'
import { rateLimitKey } from '#services/client_address'
import { newPrintedCode, readPrintedCode } from '#services/printed_code'
import { hashToken, keyedHash, newToken } from '#services/secret'

const REQUESTS = { requests: 60, duration: '15 mins' }

const hashCode = (code: string) => keyedHash('display_code', readPrintedCode(code))

/**
 * Finds the display that holds this token. One that was removed has none any more.
 */
export async function findDisplay(token: string | null) {
  if (!token) return null
  return Display.query().where('tokenHash', hashToken(token)).whereNull('removedAt').first()
}

/**
 * Gives a code to a display, and the token that it keeps: once somebody has typed
 * the code, this token opens its content. The page is public, hence a limit for
 * each address and another one for all of them.
 */
export async function askCode(token: string | null, address: string) {
  if (await findDisplay(token)) throw new DisplayLinked()
  const limit = limiter.use(REQUESTS)
  const key = `display_code_${rateLimitKey(address)}`
  if (!(await limit.attempt(key, () => true)))
    throw new TooManyAttempts(await limit.availableIn(key))

  const now = DateTime.now()
  await DisplayRequest.query().where('expiresAt', '<=', now.toJSDate()).delete()
  if (token) await DisplayRequest.query().where('tokenHash', hashToken(token)).delete()
  const pending = await DisplayRequest.query().count('* as total').firstOrFail()
  if (Number(pending.$extras.total) >= MOST_PENDING_CODES)
    throw new TooManyAttempts(CODE_LIFETIME.minutes * 60)

  const code = newPrintedCode(2, 4)
  const next = newToken()
  const expiresAt = now.plus(CODE_LIFETIME)
  await DisplayRequest.create({ codeHash: hashCode(code), tokenHash: hashToken(next), expiresAt })
  return { code, token: next, expiresAt }
}

/**
 * Links the display that shows this code. The code works once: two people who
 * type it wait for each other.
 */
export async function linkDisplay(
  {
    code,
    ...values
  }: { code: string; name: string; place: string | null; kind: DisplayKind; roomId: string | null },
  trx: TransactionClientContract
) {
  const request = await DisplayRequest.query({ client: trx })
    .where('codeHash', hashCode(code))
    .where('expiresAt', '>', DateTime.now().toJSDate())
    .forUpdate()
    .first()
  if (!request) throw new DisplayCodeRefused()
  await request.delete()
  return Display.create({ ...values, tokenHash: request.tokenHash }, { client: trx })
}
