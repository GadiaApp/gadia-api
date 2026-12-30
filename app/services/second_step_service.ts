import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { WrongSecondStep } from '#exceptions/mfa_exceptions'
import { SignedOut, TooManyAttempts } from '#exceptions/sign_in_exceptions'
import type { Outside } from '#contracts/sign_in'
import Account from '#models/account'
import ExternalIdentity from '#models/external_identity'
import Session from '#models/session'
import KnownDevices from '#services/known_devices'
import LoginAttempts from '#services/login_attempts'
import MfaService from '#services/mfa_service'
import SecurityLog from '#services/security_log'
import SessionService from '#services/session_service'
import { finishSignIn } from '#services/unfinished_sign_ins'
import SignInService, { type Browser } from '#services/sign_in_service'

/**
 * Finds the link that the waiting session comes from. Its provider can be switched off
 * meanwhile.
 */
async function readOutside(
  { externalIdentityId, providerSessionHash }: Session,
  trx: TransactionClientContract
): Promise<Outside | null> {
  if (!externalIdentityId) return null
  const { id, provider } = await ExternalIdentity.query({ client: trx })
    .where('id', externalIdentityId)
    .preload('provider', (query) => query.forShare())
    .firstOrFail()
  if (!provider.isActive) throw new SignedOut()
  return { identityId: id, sessionHash: providerSessionHash, providerName: provider.name }
}

export default class SecondStepService {
  constructor(
    private mfa = new MfaService(),
    private attempts = new LoginAttempts(),
    private log = new SecurityLog()
  ) {}

  /**
   * Checks a code, with the same waits as a password. A known device has its own
   * count: whoever stole the password cannot block the person. So do the proofs:
   * whoever finds a computer left open cannot block the sign-in.
   */
  async check(
    account: Account,
    code: string,
    browser: Browser,
    purpose: 'second-step' | 'proof' = 'second-step'
  ) {
    const { id, personId, login } = account
    const isKnown = await new KnownDevices().isKnown(login, browser.device)
    const value = isKnown ? `${id}\0${browser.device}` : id
    const attempt = await this.attempts.reserveKey(purpose, value)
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
   * Replaces the waiting session by an open one, with another token. The account
   * is locked first, as in every other change: it can be disabled meanwhile. The
   * way in stays the same.
   */
  async finish(account: Account, waiting: Session, code: string, browser: Browser) {
    await this.check(account, code, browser)
    return db.transaction(async (trx) => {
      const current = await Account.query({ client: trx }).where('id', account.id).forUpdate()
      const isWaiting = await Session.query({ client: trx }).where('id', waiting.id).first()
      if (current[0]?.status !== 'active' || !isWaiting) throw new SignedOut()
      const outside = await readOutside(waiting, trx)
      await new SessionService().close(account.id, waiting.id, trx)
      await finishSignIn(waiting.id, trx)
      const { personId } = account
      const author = { actorId: personId, source: browser }
      const detail = outside?.providerName
      await this.log.record({ kind: 'signed_in', personId, detail, ...author }, trx)
      const comingBack = outside && { ...outside, isProved: true }
      return new SignInService().openSession(account, browser, trx, true, comingBack)
    })
  }
}
