import { DateTime } from 'luxon'
import type { HttpContext } from '@adonisjs/core/http'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { GRAVE_ROUTES, PROOF_LIFETIME, type Proof } from '#contracts/mfa'
import { ProofRequired } from '#exceptions/mfa_exceptions'
import type Session from '#models/session'
import MfaService from '#services/mfa_service'

export async function proofOf(accountId: string, trx?: TransactionClientContract): Promise<Proof> {
  return (await new MfaService().isProtected(accountId, trx)) ? 'code' : 'password'
}

function isRecent({ provedAt }: Session, now: DateTime) {
  return provedAt !== null && provedAt.plus(PROOF_LIFETIME) > now
}

/**
 * Refuses a grave change when the person has not proved who they are for a while
 */
export async function requireProof(ctx: HttpContext) {
  const { request, route } = ctx
  if (GRAVE_ROUTES.includes(`${request.method()} ${route?.pattern}`)) await refuseOldProof(ctx)
}

/**
 * Same refusal, for a route where only some changes are grave
 */
export async function refuseOldProof({ signedIn }: HttpContext, trx?: TransactionClientContract) {
  if (isRecent(signedIn.session, DateTime.now())) return
  throw new ProofRequired(await proofOf(signedIn.account.id, trx))
}
