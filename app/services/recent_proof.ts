import { DateTime } from 'luxon'
import type { HttpContext } from '@adonisjs/core/http'
import { GRAVE_ROUTES, PROOF_LIFETIME, type Proof } from '#contracts/mfa'
import { ProofRequired } from '#exceptions/mfa_exceptions'
import type Session from '#models/session'
import MfaService from '#services/mfa_service'

export async function proofOf(accountId: string): Promise<Proof> {
  return (await new MfaService().isProtected(accountId)) ? 'code' : 'password'
}

function isRecent({ provedAt }: Session, now: DateTime) {
  return provedAt !== null && provedAt.plus(PROOF_LIFETIME) > now
}

/**
 * Refuses a grave change when the person has not proved who they are for a while
 */
export async function requireProof({ request, route, signedIn }: HttpContext) {
  if (!GRAVE_ROUTES.includes(`${request.method()} ${route?.pattern}`)) return
  if (isRecent(signedIn.session, DateTime.now())) return
  throw new ProofRequired(await proofOf(signedIn.account.id))
}
