import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import security from '#config/security'
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import { MfaExists, WrongSecondStep } from '#exceptions/mfa_exceptions'
import type Account from '#models/account'
import MfaMethod from '#models/mfa_method'
import { newPrintedCode, readPrintedCode } from '#services/printed_code'
import { keyedHash } from '#services/secret'
import { matchingStep, newSecret } from '#services/totp'

const BACKUP_CODES = 10

const hashBackupCode = (typed: string) => keyedHash('backup-code', readPrintedCode(typed))

/**
 * Second step of the sign-in: an application that gives codes, and backup codes
 * for the day when the phone is lost.
 */
export default class MfaService {
  async isProtected(accountId: string, trx?: TransactionClientContract): Promise<boolean> {
    const method = await this.confirmed(accountId, trx)
    return method !== null
  }

  /**
   * Gives the secret to copy in the application. Nothing is asked before
   * "finish". Starting again cancels the former secret.
   */
  async start({ id: accountId, login }: Account) {
    const secret = newSecret()
    const now = new Date()
    const { rows } = await db.rawQuery(
      `insert into mfa_methods (id, account_id, kind, secret, created_at, updated_at)
       values (:id, :accountId, 'totp', :stored, :now, :now)
       on conflict (account_id, kind) do update
         set secret = excluded.secret, updated_at = excluded.updated_at
         where mfa_methods.confirmed_at is null
       returning id`,
      { id: randomUUID(), accountId, stored: MfaService.encryptSecret(accountId, secret), now }
    )
    if (rows.length === 0) throw new MfaExists()

    const { issuer, host } = security.mfa
    const label = `${issuer}:${encodeURIComponent(`${login}@${host}`)}`
    return { secret, uri: `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}` }
  }

  /**
   * The first code proves that the application works. Returns the only copy of
   * the backup codes.
   */
  async finish(
    accountId: string,
    typed: string,
    now: DateTime = DateTime.now(),
    outer?: TransactionClientContract
  ): Promise<string[]> {
    return (outer ?? db).transaction(async (trx: TransactionClientContract) => {
      const method = await MfaMethod.query({ client: trx })
        .where({ accountId })
        .whereNull('confirmedAt')
        .forUpdate()
        .first()
      const step = method && this.stepOf(method, typed, now)
      if (!method || step === null) throw new WrongSecondStep()

      await method.merge({ confirmedAt: now, lastUsedStep: step }).save()
      return this.renewBackupCodes(accountId, trx)
    })
  }

  /**
   * Uses a code of the application or a backup code. A single query decides:
   * the same code sent twice at the same time passes once.
   */
  async use(
    accountId: string,
    typed: string,
    now: DateTime = DateTime.now(),
    trx?: TransactionClientContract
  ): Promise<'totp' | 'backup' | null> {
    const method = await this.confirmed(accountId, trx)
    if (!method) return null

    const client = trx ?? db
    const step = this.stepOf(method, typed, now)
    if (step !== null) {
      const [used] = [
        await client
          .from('mfa_methods')
          .where({ id: method.id })
          .where('last_used_step', '<', step)
          .update({ last_used_step: step }),
      ].flat()
      return Number(used) > 0 ? 'totp' : null
    }

    const row = { account_id: accountId, code_hash: hashBackupCode(typed) }
    const [removed] = [await client.from('backup_codes').where(row).delete()].flat()
    return Number(removed) > 0 ? 'backup' : null
  }

  async countBackupCodes(accountId: string): Promise<number> {
    const rows = await db.from('backup_codes').where({ account_id: accountId })
    return rows.length
  }

  /**
   * Cancels the former codes, and returns the only copy of the new ones.
   */
  async renewBackupCodes(accountId: string, trx?: TransactionClientContract): Promise<string[]> {
    const codes = Array.from({ length: BACKUP_CODES }, () => newPrintedCode(2, 5))
    const rows = codes.map((code) => ({ account_id: accountId, code_hash: hashBackupCode(code) }))
    await (trx ?? db).transaction(async (client: TransactionClientContract) => {
      await client.from('backup_codes').where({ account_id: accountId }).delete()
      await client.table('backup_codes').multiInsert(rows)
    })
    return codes
  }

  /**
   * Tells whether there was something to remove
   */
  async remove(accountId: string, trx?: TransactionClientContract): Promise<boolean> {
    const client = trx ?? db
    await client.from('backup_codes').where({ account_id: accountId }).delete()
    const [removed] = [
      await client.from('mfa_methods').where({ account_id: accountId }).delete(),
    ].flat()
    return Number(removed) > 0
  }

  private confirmed(accountId: string, client?: TransactionClientContract) {
    return MfaMethod.query({ client }).where({ accountId }).whereNotNull('confirmedAt').first()
  }

  private stepOf({ accountId, secret }: MfaMethod, typed: string, now: DateTime) {
    const code = typed.replace(/\s/g, '')
    return matchingStep(MfaService.decryptSecret(accountId, secret), code, now.toMillis())
  }

  /**
   * Returns "iv.tag.ciphertext" (base64url). The account id is authenticated,
   * so a secret copied to another account cannot be decrypted.
   */
  static encryptSecret(accountId: string, secret: string) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', security.mfa.key, iv)
    cipher.setAAD(Buffer.from(`totp:${accountId}`))
    const enc = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
    return [iv, cipher.getAuthTag(), enc].map((part) => part.toString('base64url')).join('.')
  }

  static decryptSecret(accountId: string, stored: string) {
    const [iv, tag, enc] = stored.split('.').map((part) => Buffer.from(part, 'base64url'))
    const decipher = createDecipheriv('aes-256-gcm', security.mfa.key, iv, { authTagLength: 16 })
    decipher.setAAD(Buffer.from(`totp:${accountId}`))
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8')
  }
}
