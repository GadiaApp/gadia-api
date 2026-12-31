import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { CODE_WAIT } from '#contracts/mfa'
import type { Source } from '#contracts/logs'
import type { Outside } from '#contracts/sign_in'
import { TooManyAttempts, WeakPassword, WrongCredentials } from '#exceptions/sign_in_exceptions'
import Account from '#models/account'
import { anonymizeAddress } from '#services/client_address'
import CheckSignInJob from '#jobs/check_sign_in_job'
import KnownDevices from '#services/known_devices'
import LoginAttempts from '#services/login_attempts'
import { normalizeLogin } from '#services/login_name'
import MfaService from '#services/mfa_service'
import PasswordService from '#services/password_service'
import { warnOwner } from '#services/notices'
import { forgetRecent } from '#services/recovery_email'
import { inTransaction } from '#services/queue_service'
import { newToken } from '#services/secret'
import SecurityLog from '#services/security_log'
import SessionService from '#services/session_service'
import { refuseUselessPassword } from '#services/sign_in_methods/password_rule'

/**
 * What the browser says when a person signs in
 */
export interface Browser extends Source {
  /**
   * Token of the browser, if it has one
   */
  device: string | null
  isShared: boolean
}

interface Credentials extends Browser {
  login: string
  password: string
}

interface PasswordChange {
  accountId: string
  sessionId: string
  currentPassword: string
  newPassword: string
  source: Source
}

export default class SignInService {
  constructor(
    private passwords = new PasswordService(),
    private sessions = new SessionService(),
    private devices = new KnownDevices(),
    private attempts = new LoginAttempts(),
    private log = new SecurityLog(),
    private mfa = new MfaService()
  ) {}

  async signIn({ login, password, ...browser }: Credentials) {
    const attempt = await this.attempts.reserve(login, browser.device)
    if (!attempt.allowed) throw new TooManyAttempts(attempt.retryAfter)

    const account = await Account.findBy('login', normalizeLogin(login))
    try {
      const stored = account?.status === 'active' ? account.passwordHash : null
      const isRight = await this.passwords.verify(stored, password)
      if (!account || !isRight) throw new WrongCredentials()

      return await db.transaction(async (trx) => {
        const current = await this.lockUnchanged(account.id, stored, trx)
        await this.attempts.clear(attempt.key, trx)
        const { personId } = current
        const isVerified = !(await this.mfa.isProtected(current.id, trx))
        const author = { actorId: personId, source: browser }
        if (isVerified) await this.log.record({ kind: 'signed_in', personId, ...author }, trx)
        return this.openSession(current, browser, trx, isVerified)
      })
    } catch (error) {
      if (error instanceof WrongCredentials) {
        await this.logFailure(account, browser, attempt.startsWait)
      }
      throw error
    }
  }

  /**
   * The login that was typed is not kept: people type their password there by
   * mistake. A wait makes a single line, whatever is tried until it ends.
   */
  private async logFailure(account: Account | null, source: Source, startsWait: boolean) {
    const entry = { personId: account?.personId ?? null, actorId: null, source }
    await this.log.record({ kind: 'sign_in_failed', ...entry })
    if (startsWait) await this.log.record({ kind: 'sign_in_blocked', ...entry })
  }

  /**
   * Opens a session and remembers the browser, even one that several people use:
   * a pupil could otherwise block a teacher on the computers of the school. A
   * browser that has not given the code yet is not remembered: the password may
   * be stolen. Coming from a provider says nothing about a password: the browser is
   * not remembered, and a missing code warns nobody.
   */
  async openSession(
    account: Account,
    browser: Browser,
    trx: TransactionClientContract,
    isVerified: boolean,
    outside: (Outside & { isProved: boolean }) | null = null
  ) {
    const isProved = outside?.isProved ?? isVerified
    const opening = { isVerified, isProved, outside }
    const { token, session } = await this.sessions.open(account, browser, trx, opening)
    if (outside) return { token, session, account, deviceToken: null }
    if (!isVerified) {
      await this.watch(account, session.id, browser, trx)
      return { token, session, account, deviceToken: null }
    }

    const isOurs = await this.devices.exists(browser.device, trx)
    const deviceToken = browser.device && isOurs ? browser.device : newToken()
    await this.devices.remember(account.id, deviceToken, trx)
    return { token, session, account, deviceToken }
  }

  /**
   * Checks later that the code was given
   */
  private async watch(
    { id }: Account,
    sessionId: string,
    { device, address, userAgent }: Browser,
    trx: TransactionClientContract
  ) {
    await trx.table('unfinished_sign_ins').insert({
      session_id: sessionId,
      account_id: id,
      is_own_browser: await this.devices.isOwn(id, device, trx),
      address: anonymizeAddress(address ?? '') || null,
      user_agent: userAgent?.slice(0, 255) ?? null,
      created_at: DateTime.now().toJSDate(),
    })
    await CheckSignInJob.dispatch({ sessionId })
      .in(`${CODE_WAIT.minutes + 1}m`)
      .with(inTransaction(trx))
  }

  /**
   * Asks the password again to someone who is signed in, with the same waits as
   * a sign-in.
   */
  async checkPassword({ id, personId, passwordHash }: Account, typed: string, source: Source) {
    const attempt = await this.attempts.reserveKey('password', id)
    if (!attempt.allowed) throw new TooManyAttempts(attempt.retryAfter)

    if (!(await this.passwords.verify(passwordHash, typed))) {
      const entry = { personId, actorId: personId, source }
      await this.log.record({ kind: 'password_refused', ...entry })
      throw new WrongCredentials()
    }
    await this.attempts.clear(attempt.key)
  }

  /**
   * Keeps the session used for the change and closes the others. An address
   * added a few days ago is forgotten.
   */
  async changePassword(change: PasswordChange) {
    const { accountId, sessionId, currentPassword, newPassword, source } = change
    const account = await Account.query().where('id', accountId).preload('person').firstOrFail()
    const stored = account.passwordHash
    await this.checkPassword(account, currentPassword, source)
    await refuseUselessPassword(account.personId)
    const problem = this.passwords.check(newPassword, account.login, account.person)
    if (problem) throw new WeakPassword('newPassword', problem)

    const passwordHash = await this.passwords.hash(newPassword)
    await db.transaction(async (trx) => {
      const current = await this.lockUnchanged(accountId, stored, trx)
      await current.merge({ passwordHash }).save()
      await this.sessions.closeAll(accountId, sessionId, trx)
      await warnOwner(current, 'password_changed', trx)
      const { personId } = current
      const author = { actorId: personId, source }
      await this.log.record({ kind: 'password_changed', personId, ...author }, trx)
      if (await forgetRecent(current, trx)) {
        const entry = { kind: 'recovery_email_changed' as const, personId, detail: 'removed' }
        await this.log.record({ ...entry, ...author }, trx)
      }
    })
  }

  /**
   * Reads the account again: its password can have changed, or the account can
   * have been disabled, while the password was being checked.
   */
  private async lockUnchanged(id: string, stored: string | null, trx: TransactionClientContract) {
    const account = await Account.query({ client: trx }).where({ id }).forUpdate().firstOrFail()
    if (account.status !== 'active' || account.passwordHash !== stored) throw new WrongCredentials()
    return account
  }
}
