import { randomInt } from 'node:crypto'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { type Author, SERVER, type Source } from '#contracts/logs'
import { WeakPassword, WrongCode } from '#exceptions/sign_in_exceptions'
import Account from '#models/account'
import KnownDevices from '#services/known_devices'
import LoginAttempts from '#services/login_attempts'
import { normalizeLogin } from '#services/login_name'
import PasswordService from '#services/password_service'
import { keyedHash } from '#services/secret'
import SecurityLog from '#services/security_log'
import SessionService from '#services/session_service'
import SignInService, { type Browser } from '#services/sign_in_service'

interface Activation extends Browser {
  login: string
  code: string
  password: string
}

/**
 * Neither 0 nor O, neither 1 nor I: a printed code has a single reading
 */
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
const LENGTH = 12
const VALID_DAYS = 60

function newCode() {
  const letters = Array.from({ length: LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)])
  return letters.join('').replace(/(.{4})(?=.)/g, '$1-')
}

const hashCode = (typed: string) =>
  keyedHash('activation-code', typed.toUpperCase().replace(/[^A-Z0-9]/g, ''))

export default class ActivationService {
  constructor(
    private signIn = new SignInService(),
    private passwords = new PasswordService(),
    private sessions = new SessionService(),
    private devices = new KnownDevices(),
    private attempts = new LoginAttempts(),
    private log = new SecurityLog()
  ) {}

  /**
   * Gives a new code to each account, and cancels the former one. The current
   * password still works until the code is used. Only this answer contains the
   * codes: the database keeps their fingerprints.
   */
  async issue(accountIds: string[], author: Author = SERVER, outer?: TransactionClientContract) {
    return (outer ?? db).transaction((trx: TransactionClientContract) =>
      this.issueWithin(accountIds, author, trx)
    )
  }

  private async issueWithin(
    accountIds: string[],
    author: Author,
    client: TransactionClientContract
  ) {
    const accounts = await Account.query({ client }).whereIn('id', accountIds)
    const codes = accounts.map(({ id, login }) => ({ accountId: id, login, code: newCode() }))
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
    const { person } = await this.findAccount(login, code, source)
    return { firstName: person.firstName }
  }

  /**
   * Uses the code: the person chooses a password and is signed in. Whoever used
   * the account before is signed out.
   */
  async activate({ login, code, password, ...browser }: Activation) {
    const account = await this.findAccount(login, code, browser)
    const { id, person } = account
    const problem = this.passwords.check(password, account.login, person)
    if (problem) throw new WeakPassword('password', problem)

    const passwordHash = await this.passwords.hash(password)
    return db.transaction(async (trx) => {
      const current = await Account.query({ client: trx }).where({ id }).forUpdate().firstOrFail()
      const used = await this.validCodes(code, trx).where({ account_id: id }).delete()
      if (current.status === 'disabled' || Number(used) === 0) throw new WrongCode()

      await current.merge({ passwordHash, status: 'active' }).save()
      await this.attempts.clearLogin(current.login, browser.device, trx)
      await this.devices.forgetAll(id, trx)
      await this.sessions.closeAll(id, undefined, trx)
      const { personId } = current
      const author = { actorId: personId, source: browser }
      await this.log.record({ kind: 'activated', personId, ...author }, trx)
      return this.signIn.openSession(current, browser, trx)
    })
  }

  /**
   * Makes the same queries for any wrong pair: the time of the answer does not
   * tell whether the login exists.
   */
  private async findAccount(login: string, code: string, source: Source) {
    const account = await Account.query()
      .where('login', normalizeLogin(login))
      .whereNot('status', 'disabled')
      .whereIn('id', this.validCodes(code).select('account_id'))
      .preload('person')
      .first()
    if (account) return account

    const target = await Account.findBy('login', normalizeLogin(login))
    const personId = target?.personId ?? null
    await this.log.record({ kind: 'code_refused', personId, actorId: null, source })
    throw new WrongCode()
  }

  private validCodes(code: string, trx?: TransactionClientContract) {
    return (trx ?? db)
      .from('activation_codes')
      .where({ code_hash: hashCode(code) })
      .where('expires_at', '>', DateTime.now().toJSDate())
  }
}
