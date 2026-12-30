import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import KnownDevices from '#services/known_devices'
import { normalizeLogin } from '#services/login_name'
import { keyedHash } from '#services/secret'

type Attempt =
  | {
      allowed: true
      key: string

      /**
       * Tells that the next attempts are refused, unless this one succeeds
       */
      startsWait: boolean

      /**
       * How many more can fail before a wait
       */
      remaining: number
    }
  | { allowed: false; retryAfter: number }

/**
 * Counts an attempt, unless the key is waiting: no row is returned then. The
 * wait starts at the fifth attempt, doubles from 2 to 30 minutes, and lasts
 * until the next day at the twenty-fifth.
 */
const RESERVE = `
  insert into login_attempts as a (key, count, started_at) values (:key, 1, :now)
  on conflict (key) do update set
    count = case when a.started_at <= :dayAgo then 1 else a.count + 1 end,
    started_at = case when a.started_at <= :dayAgo then :now else a.started_at end,
    blocked_until = case
      when a.started_at <= :dayAgo or a.count + 1 < 5 then null
      when a.count + 1 >= 25 then a.started_at + interval '24 hours'
      else :now::timestamptz
        + least(interval '2 minutes' * power(2, a.count + 1 - 5), interval '30 minutes')
    end
  where a.blocked_until is null or a.blocked_until <= :now
  returning count
`

const FREE_ATTEMPTS = 5

const valueOf = (login: string, device: string | null) => (device ? `${login}\0${device}` : login)

/**
 * Slows down those who guess passwords. An attempt is counted before the
 * password is checked: many attempts at the same time would otherwise all pass.
 */
export default class LoginAttempts {
  constructor(private devices = new KnownDevices()) {}

  /**
   * Counts an attempt to sign in. A device already used by the account has its
   * own count: nobody can block a person by failing on purpose elsewhere. An
   * unknown login is counted too, so that a wait does not reveal the others.
   */
  async reserve(
    typed: string,
    device: string | null,
    now: DateTime = DateTime.now()
  ): Promise<Attempt> {
    const login = normalizeLogin(typed)
    const isKnown = await this.devices.isKnown(login, device)
    return this.reserveKey('sign-in', valueOf(login, isKnown ? device : null), now)
  }

  async reserveKey(
    purpose: string,
    value: string,
    now: DateTime = DateTime.now()
  ): Promise<Attempt> {
    const key = keyedHash(purpose, value)
    const dates = { now: now.toJSDate(), dayAgo: now.minus({ hours: 24 }).toJSDate() }
    const { rows } = await db.rawQuery(RESERVE, { key, ...dates })
    if (rows.length > 0) {
      const remaining = Math.max(0, FREE_ATTEMPTS - rows[0].count)
      return { allowed: true, key, startsWait: remaining === 0, remaining }
    }

    const row = await db.from('login_attempts').where({ key }).first()
    const seconds = row?.blocked_until ? (row.blocked_until - now.toMillis()) / 1000 : 0
    return { allowed: false, retryAfter: Math.max(1, Math.ceil(seconds)) }
  }

  async clear(key: string, trx?: TransactionClientContract) {
    await (trx ?? db).from('login_attempts').where({ key }).delete()
  }

  /**
   * Forgets the failures made from this device, and from those that the account
   * does not know
   */
  async clearLogin(login: string, device: string | null, trx?: TransactionClientContract) {
    await this.clear(keyedHash('sign-in', valueOf(login, null)), trx)
    if (device) await this.clear(keyedHash('sign-in', valueOf(login, device)), trx)
  }
}
