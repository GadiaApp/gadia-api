import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Account from '#models/account'
import SecurityEvent from '#models/security_event'
import { warnOwner } from '#services/notices'
import SecurityLog from '#services/security_log'

const KIND = 'second_step_abandoned'

/**
 * Detail of the lines that were also told by mail
 */
const TOLD = 'told'

/**
 * Forgets a sign-in once its code is given
 */
export async function finishSignIn(sessionId: string, trx: TransactionClientContract) {
  return trx.from('unfinished_sign_ins').where({ session_id: sessionId }).delete()
}

/**
 * Reports a right password that no code followed: it may be stolen. Closing the
 * session does not hide it. The person receives one mail a day at most, and
 * none for a browser that only they use. The account is locked first, as when
 * the code is given at the same time.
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
    const lastMail = await SecurityEvent.query({ client: trx })
      .where({ kind: KIND, personId, detail: TOLD })
      .where('createdAt', '>', DateTime.now().minus({ days: 1 }).toJSDate())
      .first()
    const source = { address: row.address, userAgent: row.user_agent }
    const isTold = !row.is_own_browser && !lastMail && (await warnOwner(account, KIND, trx))
    const entry = { kind: KIND, personId, actorId: null, source } as const
    await new SecurityLog().record({ ...entry, detail: isTold ? TOLD : undefined }, trx)
  })
}
