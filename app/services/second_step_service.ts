import db from '@adonisjs/lucid/services/db'
import { WrongSecondStep } from '#exceptions/mfa_exceptions'
import { TooManyAttempts } from '#exceptions/sign_in_exceptions'
import type Account from '#models/account'
import type Session from '#models/session'
import KnownDevices from '#services/known_devices'
import LoginAttempts from '#services/login_attempts'
import MfaService from '#services/mfa_service'
import SecurityLog from '#services/security_log'
import SessionService from '#services/session_service'
import SignInService, { type Browser } from '#services/sign_in_service'

export default class SecondStepService {
  constructor(
    private mfa = new MfaService(),
    private attempts = new LoginAttempts(),
    private log = new SecurityLog()
  ) {}

  /**
   * Checks a code, with the same waits as a password. A known device has its own
   * count: whoever stole the password cannot block the person.
   */
  async check(account: Account, code: string, browser: Omit<Browser, 'isShared'>) {
    const { id, personId, login } = account
    const isKnown = await new KnownDevices().isKnown(login, browser.device)
    const value = isKnown ? `${id}\0${browser.device}` : id
    const attempt = await this.attempts.reserveKey('second-step', value)
    if (!attempt.allowed) throw new TooManyAttempts(attempt.retryAfter)

    const author = { actorId: personId, source: browser }
    const used = await this.mfa.use(id, code)
    if (!used) {
      await this.log.record({ kind: 'mfa_refused', personId, ...author })
      throw new WrongSecondStep()
    }
    await this.attempts.clear(attempt.key)
    if (used === 'backup') await this.log.record({ kind: 'backup_code_used', personId, ...author })
  }

  /**
   * Replaces the waiting session by an open one, with another token.
   */
  async finish(account: Account, waiting: Session, code: string, browser: Browser) {
    await this.check(account, code, browser)
    return db.transaction(async (trx) => {
      await new SessionService().close(account.id, waiting.id, trx)
      const { personId } = account
      const author = { actorId: personId, source: browser }
      await this.log.record({ kind: 'signed_in', personId, ...author }, trx)
      return new SignInService().openSession(account, browser, trx, true)
    })
  }
}
