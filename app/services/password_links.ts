import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { SERVER } from '#contracts/logs'
import Account from '#models/account'
import SecurityEvent from '#models/security_event'
import { passwordLinkText } from '#services/mail_texts'
import Mailer from '#services/mailer'
import { usableFrom } from '#services/recovery_email'
import { canHavePassword } from '#services/sign_in_methods/password_rule'
import { hashToken, newToken } from '#services/secret'
import SecurityLog from '#services/security_log'
import env from '#start/env'

const LIFETIME = { hours: 1 }
const MAX_PER_HOUR = 3
const MAX_PER_DAY = 10

/**
 * Counts the links sent since yesterday. The log keeps them: the links
 * themselves are removed as soon as one is used.
 */
async function countToday(personId: string, client: TransactionClientContract) {
  const sent = await SecurityEvent.query({ client })
    .where({ kind: 'password_link_sent', personId })
    .where('createdAt', '>', DateTime.now().minus({ days: 1 }).toJSDate())
  return sent.length
}

/**
 * Prepares a link for an account whose address can be used. The account is
 * locked: several requests at the same time do not pass the limit. A first password needs a
 * printed code, not a mailbox.
 */
async function prepare(accountId: string) {
  const now = DateTime.now()
  return db.transaction(async (trx) => {
    const account = await Account.query({ client: trx })
      .where({ id: accountId, status: 'active' })
      .forUpdate()
      .first()
    if (!account?.passwordHash) return null
    if (!account.recoveryEmail || !account.recoveryEmailVerifiedAt) return null
    if (usableFrom(account.recoveryEmailVerifiedAt) > now) return null

    if (!(await canHavePassword(account.personId, undefined, trx))) return null

    const recent = await trx
      .from('password_resets')
      .where({ account_id: accountId })
      .where('created_at', '>', now.minus({ hours: 1 }).toJSDate())
    if (recent.length >= MAX_PER_HOUR) return null
    if ((await countToday(account.personId, trx)) >= MAX_PER_DAY) return null

    const token = newToken()
    await trx.table('password_resets').insert({
      token_hash: hashToken(token),
      account_id: accountId,
      expires_at: now.plus(LIFETIME).toJSDate(),
      created_at: now.toJSDate(),
    })
    const { login, personId, recoveryEmail } = account
    return { token, login, personId, address: recoveryEmail }
  })
}

/**
 * Sends a link to choose another password, unless the request is too old: the
 * person no longer waits for it. A link that could not be sent does not count.
 */
export async function sendPasswordLink(accountId: string | null, requestedAt: DateTime) {
  if (!accountId || requestedAt.plus(LIFETIME) <= DateTime.now()) return

  const prepared = await prepare(accountId)
  if (!prepared) return

  const { token, login, personId, address } = prepared
  const link = `${env.get('APP_URL')}/nouveau-mot-de-passe#${token}`
  try {
    await new Mailer().send({ to: address, ...passwordLinkText(login, link) })
  } catch (error) {
    await db
      .from('password_resets')
      .where({ token_hash: hashToken(token) })
      .delete()
    throw error
  }
  await new SecurityLog().record({ kind: 'password_link_sent', personId, ...SERVER })
}
