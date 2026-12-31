import { DateTime } from 'luxon'
import type { Entry } from '#contracts/sign_in'
import db from '@adonisjs/lucid/services/db'
import Account from '#models/account'
import ExternalIdentity from '#models/external_identity'
import IdentityProvider from '#models/identity_provider'
import { today } from '#services/calendar'
import type { CurrentSession } from '#services/current_session'
import MfaService from '#services/mfa_service'
import { isPersonalDevice } from '#services/personal_devices'
import RightsService from '#services/rights_service'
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
 * Tells whether a session already opens all that this way in would. Any page can lead
 * a browser to a provider: that must not close a longer session, nor ask for a code
 * again.
 */
export async function isEnough({ rights }: CurrentSession, entry: Entry) {
  const { roles } = await new RightsService().load(rights.personId, today(), entry)
  return roles.every((role) => rights.roles.includes(role))
}

/**
 * Opens the account that is linked to a person of a provider. A link that does not
 * exist is never made here, and what the provider says of the person is ignored.
 * "current" is the session already open in the browser: it is not replaced by the one
 * of somebody else without asking, nor by one that opens nothing more.
 */
export async function openFromOutside(
  { id: providerId, name: providerName }: ProviderAccess,
  { subject, sessionId }: Outsider,
  browser: Browser,
  current: CurrentSession | null
): Promise<Opened | OutsideProblem | 'kept'> {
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
    if (current && current.account.id !== accountId) return 'somebody_else'

    await link.useTransaction(trx).merge({ lastUsedAt: DateTime.now() }).save()
    const sessionHash = sessionId && hashToken(sessionId)
    if (current?.step === 'done' && (await isEnough(current, { kind: 'provider', providerId }))) {
      if (current.session.externalIdentityId === link.id) {
        const own = current.session.useTransaction(trx)
        await own.merge({ providerSessionHash: sessionHash }).save()
      }
      return 'kept'
    }
    const isVerified = !(await new MfaService().isProtected(accountId, trx))
    const { personId } = account
    if (isVerified) {
      const entry = { kind: 'signed_in' as const, personId, detail: providerName }
      await new SecurityLog().record({ ...entry, actorId: personId, source: browser }, trx)
    }
    const outside = { identityId: link.id, sessionHash, providerName, isProved: false }
    const isShared = !(await isPersonalDevice(accountId, browser.device, trx))
    const place = { ...browser, isShared }
    return new SignInService().openSession(account, place, trx, isVerified, outside)
  })
}
