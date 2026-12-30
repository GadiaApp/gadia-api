import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import SendNoticeJob from '#jobs/send_notice_job'
import Account from '#models/account'
import type { StaffRoleName } from '#models/staff_role'
import { activeOn } from '#services/calendar'
import type { AccountNotice } from '#services/mail_texts'
import Mailer from '#services/mailer'
import { inTransaction } from '#services/queue_service'

/**
 * Tells the person what happened to their account, at the address that they
 * chose. Nothing is sent when the change is cancelled. Returns whether a mail
 * leaves.
 */
export async function warnOwner(
  { login, recoveryEmail }: Account,
  notice: AccountNotice,
  trx: TransactionClientContract
) {
  if (!recoveryEmail || !new Mailer().isReady) return false
  await SendNoticeJob.dispatch({ to: recoveryEmail, notice, login }).with(inTransaction(trx))
  return true
}

type StaffNotice = { notice: 'role_given'; role: StaffRoleName } | { notice: 'sign_in_changed' }

/**
 * Tells those who have one of these roles, except the author of the change
 */
async function warnStaff(
  roles: StaffRoleName[],
  payload: StaffNotice,
  authorId: string | null,
  day: string,
  trx: TransactionClientContract
) {
  if (!new Mailer().isReady) return
  const holders = activeOn(trx.from('staff_roles').whereIn('role', roles), day)
  const accounts = await Account.query({ client: trx })
    .whereIn('personId', holders.select('person_id'))
    .where('status', 'active')
    .whereNotNull('recoveryEmail')
  for (const { personId, recoveryEmail } of accounts) {
    if (personId === authorId) continue
    await SendNoticeJob.dispatch({ to: recoveryEmail!, ...payload }).with(inTransaction(trx))
  }
}

/**
 * Tells the management that a role was given, except the person who gave it: an
 * administrator can give any role, but not in secret.
 */
export async function warnManagement(
  role: StaffRoleName,
  giverId: string | null,
  day: string,
  trx: TransactionClientContract
) {
  await warnStaff(['management'], { notice: 'role_given', role }, giverId, day, trx)
}

/**
 * Tells the other administrators and the management that the ways into Gadia have
 * changed: somebody who stole an account could add a false provider.
 */
export async function warnAboutSignIn(
  authorId: string | null,
  day: string,
  trx: TransactionClientContract
) {
  await warnStaff(['admin', 'management'], { notice: 'sign_in_changed' }, authorId, day, trx)
}
