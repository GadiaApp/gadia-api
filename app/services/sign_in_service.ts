import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { TooManyAttempts, WeakPassword, WrongCredentials } from '#exceptions/sign_in_exceptions'
import Account from '#models/account'
import KnownDevices from '#services/known_devices'
import LoginAttempts from '#services/login_attempts'
import { normalizeLogin } from '#services/login_name'
import PasswordService from '#services/password_service'
import { newToken } from '#services/secret'
import SessionService from '#services/session_service'

/**
 * What the browser says when a person signs in
 */
export interface Browser {
  /**
   * Token of the browser, if it has one
   */
  device: string | null
  userAgent: string | null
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
}

export default class SignInService {
  constructor(
    private passwords = new PasswordService(),
    private sessions = new SessionService(),
    private devices = new KnownDevices(),
    private attempts = new LoginAttempts()
  ) {}

  async signIn({ login, password, ...browser }: Credentials) {
    const attempt = await this.attempts.reserve(login, browser.device)
    if (!attempt.allowed) throw new TooManyAttempts(attempt.retryAfter)

    const account = await Account.findBy('login', normalizeLogin(login))
    const stored = account?.status === 'active' ? account.passwordHash : null
    const isRight = await this.passwords.verify(stored, password)
    if (!account || !isRight) throw new WrongCredentials()

    return db.transaction(async (trx) => {
      const current = await this.lockUnchanged(account.id, stored, trx)
      await this.attempts.clear(attempt.key, trx)
      return this.openSession(current, browser, trx)
    })
  }

  /**
   * Opens a session, and remembers the browser unless several people use it.
   */
  async openSession(account: Account, browser: Browser, trx: TransactionClientContract) {
    const { token, session } = await this.sessions.open(account, browser, trx)
    if (browser.isShared) return { token, session, account, deviceToken: null }

    const isOurs = await this.devices.exists(browser.device)
    const deviceToken = browser.device && isOurs ? browser.device : newToken()
    await this.devices.remember(account.id, deviceToken, trx)
    return { token, session, account, deviceToken }
  }

  /**
   * Keeps the session used for the change and closes the others.
   */
  async changePassword({ accountId, sessionId, currentPassword, newPassword }: PasswordChange) {
    const attempt = await this.attempts.reserveKey('password', accountId)
    if (!attempt.allowed) throw new TooManyAttempts(attempt.retryAfter)

    const account = await Account.query().where('id', accountId).preload('person').firstOrFail()
    const stored = account.passwordHash
    if (!(await this.passwords.verify(stored, currentPassword))) throw new WrongCredentials()

    await this.attempts.clear(attempt.key)
    const { firstName, lastName } = account.person
    const owner = { login: account.login, firstName, lastName }
    const problem = this.passwords.check(newPassword, owner)
    if (problem) throw new WeakPassword('newPassword', problem)

    const passwordHash = await this.passwords.hash(newPassword)
    await db.transaction(async (trx) => {
      const current = await this.lockUnchanged(accountId, stored, trx)
      await current.merge({ passwordHash }).save()
      await this.sessions.closeAll(accountId, sessionId, trx)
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
