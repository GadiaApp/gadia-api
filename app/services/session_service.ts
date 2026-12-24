import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { type Role, sessionLimits } from '#contracts/session'
import { SessionNotFound } from '#exceptions/sign_in_exceptions'
import type Account from '#models/account'
import Session from '#models/session'
import { today } from '#services/calendar'
import RightsService from '#services/rights_service'
import { hashToken, newToken } from '#services/secret'

interface Device {
  isShared: boolean
  userAgent: string | null
}

/**
 * The last use is written at most once in this time, not at each request
 */
const LAST_SEEN_PRECISION = { minutes: 5 }

function isOver({ lastSeenAt, createdAt, isShared }: Session, roles: Role[], now: DateTime) {
  const { idle, total } = sessionLimits(roles, isShared)
  return lastSeenAt.plus(idle) <= now || createdAt.plus(total) <= now
}

export default class SessionService {
  /**
   * Returns the only copy of the token: the database keeps its fingerprint.
   */
  async open(account: Account, device: Device, trx: TransactionClientContract) {
    const token = newToken()
    const now: DateTime = DateTime.now()
    const session = await Session.create(
      {
        accountId: account.id,
        tokenHash: hashToken(token),
        isShared: device.isShared,
        userAgent: device.userAgent?.slice(0, 255) ?? null,
        lastSeenAt: now,
        createdAt: now,
      },
      { client: trx }
    )
    return { token, session }
  }

  /**
   * Returns the session of a token if it can still be used, and extends it. Its
   * limits follow the roles of the day, not those of the day it was opened.
   */
  async find(token: string, now: DateTime = DateTime.now()) {
    const session = await Session.query()
      .where('tokenHash', hashToken(token))
      .preload('account')
      .first()
    if (session?.account.status !== 'active') return null

    const { account } = session
    const rights = await new RightsService().load(account.personId, today(undefined, now))
    if (isOver(session, rights.strictestRoles, now)) return null

    if (session.lastSeenAt.plus(LAST_SEEN_PRECISION) <= now) {
      await Session.query().where('id', session.id).update({ lastSeenAt: now.toJSDate() })
    }
    return { session, account, rights }
  }

  async list(accountId: string, now: DateTime = DateTime.now()) {
    const sessions = await Session.query()
      .where({ accountId })
      .preload('account')
      .orderBy('lastSeenAt', 'desc')
    if (sessions.length === 0) return []

    const { personId } = sessions[0].account
    const { strictestRoles } = await new RightsService().load(personId, today(undefined, now))
    return sessions.filter((session) => !isOver(session, strictestRoles, now))
  }

  async close(accountId: string, id: string) {
    const [closed] = await Session.query().where({ accountId, id }).delete()
    if (Number(closed) === 0) throw new SessionNotFound()
  }

  async closeToken(token: string) {
    await Session.query().where('tokenHash', hashToken(token)).delete()
  }

  async closeAll(accountId: string, except?: string, trx?: TransactionClientContract) {
    const query = Session.query({ client: trx }).where({ accountId })
    if (except) query.whereNot('id', except)
    await query.delete()
  }
}
