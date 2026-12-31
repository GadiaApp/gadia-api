import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import { LONGEST_SESSION } from '#contracts/session'

/**
 * A code that is over is kept for a while, only to say so to whoever still has the sheet
 */
const EXPLAINED_CODES = { days: 60 }

export default class SignInPurgeService {
  /**
   * Removes the sessions that no role can use any more, the expired codes, the
   * devices unused for as long as a session can last, and the attempts and
   * the unfinished second steps of former days, with the codes and the links
   * sent by mail, and those who never came back from a provider. Returns how many of each.
   */
  async run(now: DateTime = DateTime.now()) {
    const { idle, total } = LONGEST_SESSION
    const oldest = now.minus(total).toJSDate()
    const sessions = await db
      .from('sessions')
      .where('last_seen_at', '<=', now.minus(idle).toJSDate())
      .orWhere('created_at', '<=', oldest)
      .delete()
    const codes = await db
      .from('activation_codes')
      .where('expires_at', '<=', now.minus(EXPLAINED_CODES).toJSDate())
      .delete()
    const devices = await db.from('known_devices').where('last_used_at', '<=', oldest).delete()
    const attempts = await db
      .from('login_attempts')
      .where('started_at', '<=', now.minus({ hours: 24 }).toJSDate())
      .delete()
    await db
      .from('mfa_methods')
      .whereNull('confirmed_at')
      .where('updated_at', '<=', now.minus({ hours: 24 }).toJSDate())
      .delete()
    for (const table of [
      'email_checks',
      'password_resets',
      'sign_in_requests',
      'logout_receipts',
    ]) {
      await db.from(table).where('expires_at', '<=', now.toJSDate()).delete()
    }
    return {
      sessions,
      codes,
      devices,
      attempts,
    }
  }
}
