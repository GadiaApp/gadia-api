import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { MailUnset, WrongLink } from '#exceptions/recovery_exceptions'
import { WeakPassword } from '#exceptions/sign_in_exceptions'
import SendPasswordResetJob from '#jobs/send_password_reset_job'
import Account from '#models/account'
import KnownDevices from '#services/known_devices'
import LoginAttempts from '#services/login_attempts'
import { normalizeLogin } from '#services/login_name'
import Mailer from '#services/mailer'
import MfaService from '#services/mfa_service'
import PasswordService from '#services/password_service'
import { warnOwner } from '#services/notices'
import { cancelLinks } from '#services/recovery_email'
import { hashToken } from '#services/secret'
import SecurityLog from '#services/security_log'
import SessionService from '#services/session_service'
import { refuseUselessPassword } from '#services/sign_in_methods/password_rule'
import SignInService, { type Browser } from '#services/sign_in_service'

interface Reset extends Browser {
  token: string
  password: string
}

/**
 * Lets a person choose another password with a link received by mail
 */
export default class PasswordReset {
  constructor(private passwords = new PasswordService()) {}

  /**
   * Makes the same queries for any login, and tells nothing: the worker finds
   * out whether a link can be sent. The login that was typed is not kept.
   */
  async ask(login: string) {
    if (!new Mailer().isReady) throw new MailUnset()
    const account = await Account.findBy('login', normalizeLogin(login))
    const requestedAt = DateTime.now().toISO()
    await SendPasswordResetJob.dispatch({ accountId: account?.id ?? null, requestedAt })
  }

  /**
   * Tells whose account the link opens: a link sent by someone else must not
   * pass for one's own
   */
  async check(token: string) {
    const { login } = await this.findAccount(token)
    return { login }
  }

  /**
   * Whoever used the account before is signed out. A second step is still
   * asked: the mailbox may be stolen.
   */
  async reset({ token, password, ...browser }: Reset) {
    const account = await this.findAccount(token)
    const problem = this.passwords.check(password, account.login, account.person)
    if (problem) throw new WeakPassword('password', problem)

    const passwordHash = await this.passwords.hash(password)
    return db.transaction(async (trx) => {
      const { id } = account
      const current = await Account.query({ client: trx }).where({ id }).forUpdate().firstOrFail()
      const [used] = [await this.validLinks(token, trx).delete()].flat()
      if (current.status !== 'active' || Number(used) === 0) throw new WrongLink()

      await current.merge({ passwordHash }).save()
      await cancelLinks(id, trx)
      await warnOwner(current, 'password_changed', trx)
      await new LoginAttempts().clearLogin(current.login, browser.device, trx)
      await new KnownDevices().forgetAll(id, trx)
      await new SessionService().closeAll(id, undefined, trx)
      const { personId } = current
      const author = { actorId: personId, source: browser }
      await new SecurityLog().record({ kind: 'password_reset', personId, ...author }, trx)
      const isVerified = !(await new MfaService().isProtected(id, trx))
      return new SignInService().openSession(current, browser, trx, isVerified)
    })
  }

  private async findAccount(token: string) {
    const found = await this.validLinks(token).first()
    const account = await Account.query()
      .where({ id: found?.account_id ?? null, status: 'active' })
      .whereNotNull('passwordHash')
      .preload('person')
      .first()
    if (!account) throw new WrongLink()
    await refuseUselessPassword(account.personId)
    return account
  }

  private validLinks(token: string, trx?: TransactionClientContract) {
    return (trx ?? db)
      .from('password_resets')
      .where({ token_hash: hashToken(token) })
      .where('expires_at', '>', DateTime.now().toJSDate())
  }
}
