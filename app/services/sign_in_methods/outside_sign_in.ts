import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import Account from '#models/account'
import ExternalIdentity from '#models/external_identity'
import IdentityProvider from '#models/identity_provider'
import MfaService from '#services/mfa_service'
import { hashToken } from '#services/secret'
import SecurityLog from '#services/security_log'
import type { Outsider, ProviderAccess } from '#services/sign_in_methods/provider_client'
import SignInService, { type Browser } from '#services/sign_in_service'

/**
 * Why somebody whom the provider knows cannot come in
 */
export type OutsideProblem = 'unlinked' | 'unavailable' | 'somebody_else'

type Opened = Awaited<ReturnType<SignInService['openSession']>>

/**
 * Opens the account that is linked to a person of a provider. A link that does not
 * exist is never made here, and what the provider says of the person is ignored.
 * "currentAccountId" is the account already open in the browser: it is not replaced
 * by another one without asking.
 */
export async function openFromOutside(
  { id: providerId, name: providerName }: ProviderAccess,
  { subject, sessionId }: Outsider,
  browser: Browser,
  currentAccountId: string | null
): Promise<Opened | OutsideProblem> {
  return db.transaction(async (trx) => {
    const link = await ExternalIdentity.query({ client: trx })
      .where({ providerId, subject })
      .first()
    if (!link) return 'unlinked'

    const { accountId } = link
    const lock = Account.query({ client: trx }).where('id', accountId).forUpdate()
    const account = await lock.firstOrFail()
    const isStillLinked = await ExternalIdentity.query({ client: trx }).where('id', link.id).first()
    const isStillOn = await IdentityProvider.query({ client: trx })
      .where({ id: providerId, isActive: true })
      .forShare()
      .first()
    if (!isStillLinked) return 'unlinked'
    if (account.status !== 'active' || !isStillOn) return 'unavailable'
    if (currentAccountId !== null && currentAccountId !== accountId) return 'somebody_else'

    await link.useTransaction(trx).merge({ lastUsedAt: DateTime.now() }).save()
    const isVerified = !(await new MfaService().isProtected(accountId, trx))
    const { personId } = account
    if (isVerified) {
      const entry = { kind: 'signed_in' as const, personId, detail: providerName }
      await new SecurityLog().record({ ...entry, actorId: personId, source: browser }, trx)
    }
    const sessionHash = sessionId && hashToken(sessionId)
    const outside = { identityId: link.id, sessionHash, providerName, isProved: false }
    return new SignInService().openSession(account, browser, trx, isVerified, outside)
  })
}
