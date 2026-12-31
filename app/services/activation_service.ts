import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { type Author, SERVER, type Source } from '#contracts/logs'
import { TooManyAttempts, WeakPassword, WrongCode } from '#exceptions/sign_in_exceptions'
import Account from '#models/account'
import { type CodeRights, isStillTrusted } from '#services/code_issuers'
import KnownDevices from '#services/known_devices'
import LoginAttempts from '#services/login_attempts'
import { normalizeLogin } from '#services/login_name'
import MfaService from '#services/mfa_service'
import { newPrintedCode, readPrintedCode } from '#services/printed_code'
import PasswordService from '#services/password_service'
import { forgetRecovery } from '#services/recovery_email'
import { keyedHash } from '#services/secret'
import SecurityLog from '#services/security_log'
import SessionService from '#services/session_service'
import { refuseUselessPassword } from '#services/sign_in_methods/password_rule'
import SignInService, { type Browser } from '#services/sign_in_service'

interface Activation extends Browser {
  login: string
  code: string
  password: string
}

const VALID_DAYS = 60

const hashCode = (typed: string) => keyedHash('activation-code', readPrintedCode(typed))

export default class ActivationService {
  constructor(
    private signIn = new SignInService(),
    private passwords = new PasswordService(),
    private sessions = new SessionService(),
    private devices = new KnownDevices(),
    private attempts = new LoginAttempts(),
    private log = new SecurityLog(),
    private mfa = new MfaService()
  ) {}

  /**
   * Gives a new code to each account, and cancels the former one. The current
   * password still works until the code is used. Only this answer contains the
   * codes: the database keeps their fingerprints. "rights" gives those that
   * were needed for each account: without them, the code of a person is refused.
   */
  async issue(
    accountIds: string[],
    author: Author = SERVER,
    outer?: TransactionClientContract,
    rights: ReadonlyMap<string, CodeRights> = new Map()
  ) {
    return (outer ?? db).transaction((trx: TransactionClientContract) =>
      this.issueWithin(accountIds, author, trx, rights)
    )
  }

  private async issueWithin(
    accountIds: string[],
    author: Author,
    client: TransactionClientContract,
    rights: ReadonlyMap<string, CodeRights>
  ) {
    const accounts = await Account.query({ client }).whereIn('id', accountIds)
    const codes = accounts.map(({ id, login }) => ({
      accountId: id,
      login,
      code: newPrintedCode(3, 4),
    }))
    if (codes.length === 0) return []

    const now = DateTime.now()
    const dates = {
      expires_at: now.plus({ days: VALID_DAYS }).toJSDate(),
      created_at: now.toJSDate(),
    }
    await client
      .table('activation_codes')
      .knexQuery.insert(
        codes.map(({ accountId, code }) => ({
          account_id: accountId,
          code_hash: hashCode(code),
          issued_by: author.actorId,
          uses_own_right: rights.get(accountId)?.usesOwnRight ?? false,
          role_ids: rights.get(accountId)?.roleIds ?? [],
          delegation_ids: rights.get(accountId)?.delegationIds ?? [],
          ...dates,
        }))
      )
      .onConflict('account_id')
      .merge()
    for (const { personId } of accounts) {
      await this.log.record({ kind: 'code_issued', personId, ...author }, client)
    }
    return codes
  }

  async cancelCode(accountId: string, trx: TransactionClientContract) {
    await trx.from('activation_codes').where({ account_id: accountId }).delete()
  }

  /**
   * Tells whose code it is, before a password is chosen
   */
  async check(login: string, code: string, source: Source) {
    const { person, personId } = await this.findAccount(login, code, source)
    await refuseUselessPassword(personId)
    return { firstName: person.firstName }
  }

  /**
   * Uses the code: the person chooses a password and is signed in. Whoever used
   * the account before is signed out, and their recovery address is forgotten: a
   * thief would otherwise come back with it. A second step is still asked: the
   * sheet may be stolen.
   */
  async activate({ login, code, password, ...browser }: Activation) {
    const account = await this.findAccount(login, code, browser)
    const { id, person } = account
    await refuseUselessPassword(account.personId)
    const problem = this.passwords.check(password, account.login, person)
    if (problem) throw new WeakPassword('password', problem)

    const passwordHash = await this.passwords.hash(password)
    return db.transaction(async (trx) => {
      const current = await Account.query({ client: trx }).where({ id }).forUpdate().firstOrFail()
      if (current.status === 'disabled') throw new WrongCode()
      await this.useCode(id, code, trx)

      await current.merge({ passwordHash, status: 'active' }).save()
      await this.attempts.clearLogin(current.login, browser.device, trx)
      await this.devices.forgetAll(id, trx)
      await this.sessions.closeAll(id, undefined, trx)
      await forgetRecovery(current, trx)
      const { personId } = current
      const author = { actorId: personId, source: browser }
      await this.log.record({ kind: 'activated', personId, ...author }, trx)
      const isVerified = !(await this.mfa.isProtected(id, trx))
      return this.signIn.openSession(current, browser, trx, isVerified)
    })
  }

  /**
   * Uses the code of an account that is locked: it works once.
   */
  async useCode(accountId: string, code: string, trx: TransactionClientContract) {
    const isTrusted = await this.isTrusted(accountId, trx)
    const used = isTrusted
      ? await this.validCodes(code, trx).where({ account_id: accountId }).delete()
      : 0
    if (Number(used) === 0) throw new WrongCode()
  }

  /**
   * Uses the code of somebody who is signed in, to prove who they are. It waits after a few
   * failures, as a password does.
   */
  async prove({ id, personId }: Account, code: string, source: Source) {
    const attempt = await this.attempts.reserveKey('password', id)
    if (!attempt.allowed) throw new TooManyAttempts(attempt.retryAfter)
    try {
      await db.transaction(async (trx) => {
        await Account.query({ client: trx }).where({ id }).forUpdate().firstOrFail()
        await this.useCode(id, code, trx)
        await this.attempts.clear(attempt.key, trx)
      })
    } catch (error) {
      if (error instanceof WrongCode) {
        await this.log.record({ kind: 'code_refused', personId, actorId: personId, source })
      }
      throw error
    }
  }

  /**
   * Tells when the code of this account stopped working, or null: any other login or code
   * says nothing. The code of somebody who lost their right is not told either.
   */
  async expiryOf(login: string, code: string): Promise<DateTime | null> {
    const row = await db
      .from('activation_codes')
      .join('accounts', 'accounts.id', 'account_id')
      .where({ login: normalizeLogin(login), code_hash: hashCode(code) })
      .whereNot('status', 'disabled')
      .where('expires_at', '<=', DateTime.now().toJSDate())
      .select('account_id', 'expires_at')
      .first()
    if (!row || !(await this.isTrusted(row.account_id))) return null
    return DateTime.fromJSDate(row.expires_at)
  }

  /**
   * Makes the same queries for any wrong pair: the time of the answer does not
   * tell whether the login exists.
   */
  async findAccount(login: string, code: string, source: Source) {
    const account = await Account.query()
      .where('login', normalizeLogin(login))
      .whereNot('status', 'disabled')
      .whereIn('id', this.validCodes(code).select('account_id'))
      .preload('person')
      .first()
    if (account && (await this.isTrusted(account.id))) return account

    const target = await Account.findBy('login', normalizeLogin(login))
    const personId = target?.personId ?? null
    await this.log.record({ kind: 'code_refused', personId, actorId: null, source })
    throw new WrongCode()
  }

  private async isTrusted(accountId: string, trx?: TransactionClientContract) {
    const client = trx ?? db.connection()
    const row = await client.from('activation_codes').where({ account_id: accountId }).first()
    if (!row) return false
    const given = {
      issuedBy: row.issued_by,
      usesOwnRight: row.uses_own_right,
      roleIds: row.role_ids,
      delegationIds: row.delegation_ids,
    }
    return isStillTrusted(given, client)
  }

  private validCodes(code: string, trx?: TransactionClientContract) {
    return (trx ?? db)
      .from('activation_codes')
      .where({ code_hash: hashCode(code) })
      .where('expires_at', '>', DateTime.now().toJSDate())
  }
}
