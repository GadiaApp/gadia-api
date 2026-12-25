import { randomUUID } from 'node:crypto'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Author } from '#contracts/logs'
import { MailUnset, WrongEmailCode } from '#exceptions/recovery_exceptions'
import { TooManyAttempts } from '#exceptions/sign_in_exceptions'
import SendEmailCheckJob from '#jobs/send_email_check_job'
import Account from '#models/account'
import { hashEmailCode } from '#services/email_checks'
import LoginAttempts from '#services/login_attempts'
import Mailer from '#services/mailer'
import { warnOwner } from '#services/notices'
import { inTransaction } from '#services/queue_service'
import SecurityLog from '#services/security_log'

const CODE_LIFETIME = { minutes: 30 }
const MAX_ATTEMPTS = 5

/**
 * Time before a new address can change a password: the person can still notice
 * that someone else added it.
 */
const WAIT = { days: 7 }

const isSame = (a: string | null, b: string) => a?.toLowerCase() === b.toLowerCase()

export const usableFrom = (verifiedAt: DateTime) => verifiedAt.plus(WAIT)

/**
 * Forgets the address, the one being verified and the links already sent. Used
 * whenever someone else may have chosen them.
 */
export async function forgetRecovery(account: Account, trx: TransactionClientContract) {
  await warnOwner(account, 'recovery_email_removed', trx)
  account.useTransaction(trx)
  await account.merge({ recoveryEmail: null, recoveryEmailVerifiedAt: null }).save()
  await cancelLinks(account.id, trx)
}

/**
 * After a new password, forgets an address that is still waiting: a thief may
 * have added it. Returns whether there was one.
 */
export async function forgetRecent(account: Account, trx: TransactionClientContract) {
  const { recoveryEmailVerifiedAt } = account
  await cancelLinks(account.id, trx)
  if (!recoveryEmailVerifiedAt || usableFrom(recoveryEmailVerifiedAt) <= DateTime.now()) {
    return false
  }
  await forgetRecovery(account, trx)
  return true
}

/**
 * Refuses the links already sent to choose another password, and the code sent
 * to an address that is not verified yet
 */
export async function cancelLinks(accountId: string, trx: TransactionClientContract) {
  await trx.from('password_resets').where({ account_id: accountId }).delete()
  await trx.from('email_checks').where({ account_id: accountId }).delete()
}

/**
 * Address that a person chooses to get back into their account. The one that
 * the school wrote never does it.
 */
export default class RecoveryEmail {
  constructor(
    private account: Account,
    private author: Author,
    private attempts = new LoginAttempts(),
    private log = new SecurityLog()
  ) {}

  async describe() {
    const { id, recoveryEmail, recoveryEmailVerifiedAt } = this.account
    const check = await db
      .from('email_checks')
      .where({ account_id: id })
      .where('expires_at', '>', DateTime.now().toJSDate())
      .first()
    return {
      address: recoveryEmail,
      verifiedAt: recoveryEmailVerifiedAt?.toUTC().toISO() ?? null,
      usableFrom: recoveryEmailVerifiedAt && usableFrom(recoveryEmailVerifiedAt).toUTC().toISO(),
      pending: (check?.address as string | undefined) ?? null,
    }
  }

  /**
   * Counts the requests of the person, and those for the address: nobody can
   * flood someone else. A confirmed address does not reset the count.
   */
  async ask(address: string) {
    if (!new Mailer().isReady) throw new MailUnset()
    await this.reserve('recovery-email', this.account.id)
    await this.reserve('recovery-target', address.toLowerCase())

    const now = DateTime.now()
    const check = {
      id: randomUUID(),
      account_id: this.account.id,
      address,
      code_hash: null,
      attempts: 0,
      expires_at: now.plus(CODE_LIFETIME).toJSDate(),
      created_at: now.toJSDate(),
    }
    await db.transaction(async (trx) => {
      await trx.table('email_checks').knexQuery.insert(check).onConflict('account_id').merge()
      await SendEmailCheckJob.dispatch({ checkId: check.id }).with(inTransaction(trx))
    })
  }

  /**
   * The try is counted before the code is compared: many tries at the same time
   * would otherwise all pass.
   */
  async confirm(typed: string) {
    const [check] = await db
      .from('email_checks')
      .where({ account_id: this.account.id })
      .where('expires_at', '>', DateTime.now().toJSDate())
      .where('attempts', '<', MAX_ATTEMPTS)
      .increment('attempts', 1)
      .returning(['id', 'address', 'code_hash'])
    if (!check || check.code_hash !== hashEmailCode(check.id, typed)) throw new WrongEmailCode()

    await this.change('set', async (account, trx) => {
      const used = await trx.from('email_checks').where({ id: check.id }).delete()
      if (Number([used].flat()[0]) === 0) throw new WrongEmailCode()

      const isKept = isSame(account.recoveryEmail, check.address)
      const verifiedAt = isKept ? account.recoveryEmailVerifiedAt : DateTime.now()
      if (!isKept) {
        await cancelLinks(account.id, trx)
        await warnOwner(account, 'recovery_email_removed', trx)
      }
      account.merge({ recoveryEmail: check.address, recoveryEmailVerifiedAt: verifiedAt })
      await account.save()
    })
  }

  async remove() {
    await this.change('removed', (account, trx) => forgetRecovery(account, trx))
  }

  private async reserve(purpose: string, value: string) {
    const attempt = await this.attempts.reserveKey(purpose, value)
    if (!attempt.allowed) throw new TooManyAttempts(attempt.retryAfter)
  }

  private change(
    detail: 'set' | 'removed',
    apply: (account: Account, trx: TransactionClientContract) => Promise<void>
  ) {
    const { id, personId } = this.account
    return db.transaction(async (trx) => {
      const account = await Account.query({ client: trx }).where({ id }).forUpdate().firstOrFail()
      await apply(account, trx)
      const entry = { kind: 'recovery_email_changed' as const, personId, detail, ...this.author }
      await this.log.record(entry, trx)
    })
  }
}
