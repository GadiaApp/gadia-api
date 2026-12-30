import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Account from '#models/account'
import ExternalIdentity from '#models/external_identity'
import ActivationService from '#services/activation_service'
import KnownDevices from '#services/known_devices'
import MfaService from '#services/mfa_service'
import { forgetRecovery } from '#services/recovery_email'
import SessionService from '#services/session_service'

/**
 * Closes the sessions of a person, except one. The account is locked: a sign-in
 * or an activation is seen, or comes after.
 */
export async function closeSessions(
  personId: string,
  trx: TransactionClientContract,
  keptSessionId?: string
) {
  const account = await Account.query({ client: trx }).where({ personId }).forUpdate().first()
  if (account) await new SessionService().closeAll(account.id, keptSessionId, trx)
  return account
}

/**
 * Someone else may have chosen the password, or added their phone or their
 * address, or linked it to their own account of a provider, when the account only showed
 * a family.
 */
export async function forgetPassword(account: Account, trx: TransactionClientContract) {
  const status = account.status === 'disabled' ? 'disabled' : 'pending'
  await account.merge({ status, passwordHash: null }).save()
  await forgetRecovery(account, trx)
  await new KnownDevices().forgetAll(account.id, trx)
  await new MfaService().remove(account.id, trx)
  await ExternalIdentity.query({ client: trx }).where('accountId', account.id).delete()
}

/**
 * Makes the account of a person useless until they get a new code: they start to
 * work at the school.
 */
export async function restartAccount(personId: string, trx: TransactionClientContract) {
  const account = await closeSessions(personId, trx)
  if (!account) return
  await new ActivationService().cancelCode(account.id, trx)
  await forgetPassword(account, trx)
}
