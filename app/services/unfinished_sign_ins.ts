import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Account from '#models/account'
import SecurityEvent from '#models/security_event'
import { warnOwner } from '#services/notices'
import SecurityLog from '#services/security_log'

const KIND = 'second_step_abandoned'

/**
 * Forgets a sign-in once its code is given
 */
export async function finishSignIn(sessionId: string, trx: TransactionClientContract) {
  return trx.from('unfinished_sign_ins').where({ session_id: sessionId }).delete()
}

/**
 * Reports a right password that no code followed: it may be stolen. Closing the
 * session does not hide it. The person receives one mail a day at most. The
 * account is locked first, as when the code is given at the same time.
 */
export async function reportUnfinished(sessionId: string) {
  await db.transaction(async (trx) => {
    const row = await trx.from('unfinished_sign_ins').where({ session_id: sessionId }).first()
    if (!row) return

    const query = Account.query({ client: trx }).where('id', row.account_id)
    const account = await query.forUpdate().firstOrFail()
    const [removed] = [await finishSignIn(sessionId, trx)].flat()
    if (Number(removed) === 0) return

    const { personId } = account
    const known = await SecurityEvent.query({ client: trx })
      .where({ kind: KIND, personId })
      .where('createdAt', '>', DateTime.now().minus({ days: 1 }).toJSDate())
      .first()
    const source = { address: row.address, userAgent: row.user_agent }
    await new SecurityLog().record({ kind: KIND, personId, actorId: null, source }, trx)
    if (!known) await warnOwner(account, KIND, trx)
  })
}
