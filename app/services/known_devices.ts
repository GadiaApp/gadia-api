import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { hashToken } from '#services/secret'

/**
 * Remembers which browsers each account has used. A family computer has a
 * single token, known by several accounts.
 */
export default class KnownDevices {
  async isKnown(login: string, token: string | null): Promise<boolean> {
    const row = await db
      .from('known_devices')
      .join('accounts', 'accounts.id', 'known_devices.account_id')
      .where({ login, device_hash: hashToken(token ?? '') })
      .select('login')
      .first()
    return row !== null
  }

  /**
   * Tells whether this account is the only one to use the browser: the children
   * also use the computer of a family
   */
  async isOwn(accountId: string, token: string | null, trx: TransactionClientContract) {
    const accounts = await trx.from('known_devices').where({ device_hash: hashToken(token ?? '') })
    return accounts.length === 1 && accounts[0].account_id === accountId
  }

  /**
   * Tells whether Gadia gave this token, to any account
   */
  async exists(token: string | null, trx: TransactionClientContract): Promise<boolean> {
    const deviceHash = hashToken(token ?? '')
    return (await trx.from('known_devices').where({ device_hash: deviceHash }).first()) !== null
  }

  async remember(accountId: string, token: string, trx: TransactionClientContract) {
    await trx
      .table('known_devices')
      .insert({ account_id: accountId, device_hash: hashToken(token), last_used_at: new Date() })
      .knexQuery.onConflict(['account_id', 'device_hash'])
      .merge()
  }

  /**
   * Forgets the browsers that only gave a password, except the one in use. Each
   * known device has its own count of attempts: a thief could otherwise prepare
   * many of them before the second step.
   */
  async keepOnly(accountId: string, token: string | null, trx: TransactionClientContract) {
    const isOurs = await this.exists(token, trx)
    await this.forgetAll(accountId, trx)
    if (token && isOurs) await this.remember(accountId, token, trx)
  }

  async forgetAll(accountId: string, trx: TransactionClientContract) {
    await trx.from('known_devices').where({ account_id: accountId }).delete()
  }
}
