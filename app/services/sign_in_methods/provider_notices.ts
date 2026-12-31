import db from '@adonisjs/lucid/services/db'
import { SERVER } from '#contracts/logs'
import { NoticeRefused } from '#exceptions/provider_exceptions'
import Account from '#models/account'
import Session from '#models/session'
import { limitRefusals } from '#services/address_limit'
import { hashToken } from '#services/secret'
import SecurityLog from '#services/security_log'
import ProviderClient, {
  type ProviderAccess,
  type SignOutNotice,
} from '#services/sign_in_methods/provider_client'

async function readNotice(provider: ProviderAccess, token: string): Promise<SignOutNotice | null> {
  try {
    return await new ProviderClient(provider).readNotice(token)
  } catch (error) {
    if (error instanceof NoticeRefused) return null
    throw error
  }
}

/**
 * Closes what a provider opened, when the person signs out there. A notice works once. It
 * ends the session that it names, and those that the provider never named; without any name,
 * all those of the person, on their own devices too. The sessions of a Gadia account and of
 * another link stay. The accounts are locked: a session that a second step is replacing at
 * the same time does not escape.
 */
export async function hearSignOut(provider: ProviderAccess, token: string, address: string) {
  const notice = await limitRefusals(
    address,
    () => readNotice(provider, token),
    (found) => found === null
  )
  if (!notice) throw new NoticeRefused()

  const { id, subject, sessionId, expiresAt } = notice
  await db.transaction(async (trx) => {
    const receipt = { provider_id: provider.id, notice_hash: hashToken(id), expires_at: expiresAt }
    const added = await trx
      .table('logout_receipts')
      .knexQuery.insert(receipt)
      .onConflict()
      .ignore()
      .returning('notice_hash')
    if (added.length === 0) return

    const matching = () => {
      const sessions = Session.query({ client: trx }).whereHas('externalIdentity', (link) => {
        link.where('providerId', provider.id)
        if (subject) link.where({ subject })
      })
      if (!sessionId) return sessions
      return sessions.where((either) => {
        either.where('providerSessionHash', hashToken(sessionId))
        if (subject) either.orWhereNull('providerSessionHash')
      })
    }
    const open = await matching()
    const accountIds = open.map(({ accountId }) => accountId)
    await Account.query({ client: trx }).whereIn('id', accountIds).orderBy('id').forUpdate()
    const closed = await matching().preload('account')
    const ids = closed.map((session) => session.id)
    await Session.query({ client: trx }).whereIn('id', ids).delete()

    for (const personId of new Set(closed.map(({ account }) => account.personId))) {
      const entry = { kind: 'provider_signed_out' as const, personId, detail: provider.name }
      await new SecurityLog().record({ ...entry, ...SERVER }, trx)
    }
  })
}
