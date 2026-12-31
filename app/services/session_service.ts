import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { CODE_WAIT, type SignInStep, stepOf } from '#contracts/mfa'
import { type Role, sessionLimits } from '#contracts/session'
import { ANY_ENTRY, type Entry, GADIA, type Outside } from '#contracts/sign_in'
import type { Source } from '#contracts/logs'
import { SessionNotFound } from '#exceptions/sign_in_exceptions'
import type Account from '#models/account'
import CalendarAddress from '#models/calendar_address'
import Session from '#models/session'
import { today } from '#services/calendar'
import MfaService from '#services/mfa_service'
import RightsService, { type Rights } from '#services/rights_service'
import { hashToken, newToken } from '#services/secret'
import SecurityLog from '#services/security_log'

interface Device {
  isShared: boolean
  userAgent: string | null
}

interface Opening {
  /**
   * False while a code is awaited
   */
  isVerified?: boolean

  /**
   * False for somebody who comes from a provider: it does not ask for their password
   * again, so nothing shows who is at the keyboard
   */
  isProved?: boolean
  outside?: Outside | null
}

/**
 * The last use is written at most once in this time, not at each request
 */
const LAST_SEEN_PRECISION = { minutes: 5 }

/**
 * Needs the link that opened the session
 */
export const entryOf = ({ externalIdentityId, externalIdentity }: Session): Entry =>
  externalIdentityId ? { kind: 'provider', providerId: externalIdentity.providerId } : GADIA

export async function readStep({ accountId, verifiedAt }: Session, rights: Rights) {
  const isProtected = await new MfaService().isProtected(accountId)
  return stepOf(verifiedAt !== null, isProtected, rights.strictestRoles, rights.isClosed)
}

function isOver(session: Session, roles: Role[], step: SignInStep, now: DateTime) {
  const { lastSeenAt, createdAt, isShared } = session
  if (step === 'code' && createdAt.plus(CODE_WAIT) <= now) return true

  const { idle, total } = sessionLimits(roles, isShared)
  return lastSeenAt.plus(idle) <= now || createdAt.plus(total) <= now
}

export default class SessionService {
  /**
   * Returns the only copy of the token: the database keeps its fingerprint.
   */
  async open(
    account: Account,
    device: Device,
    trx: TransactionClientContract,
    { isVerified = true, isProved = isVerified, outside = null }: Opening = {}
  ) {
    const token = newToken()
    const now: DateTime = DateTime.now()
    const session = await Session.create(
      {
        accountId: account.id,
        tokenHash: hashToken(token),
        isShared: device.isShared,
        userAgent: device.userAgent?.slice(0, 255) ?? null,
        lastSeenAt: now,
        verifiedAt: isVerified ? now : null,
        provedAt: isProved ? now : null,
        createdAt: now,
        externalIdentityId: outside?.identityId ?? null,
        providerSessionHash: outside?.sessionHash ?? null,
      },
      { client: trx }
    )
    return { token, session }
  }

  /**
   * Returns the session of a token if it can still be used, and extends it. Its
   * limits follow the roles of the day, not those of the day it was opened. A
   * session that is over is removed: the end of a role cannot bring it back. A page that reads
   * itself again is not a use, and extends nothing.
   */
  async find(token: string, now: DateTime = DateTime.now(), isUsed = true) {
    const session = await Session.query()
      .where('tokenHash', hashToken(token))
      .preload('account')
      .preload('externalIdentity')
      .first()
    if (session?.account.status !== 'active') return null

    const { account } = session
    const day = today(undefined, now)
    const rights = await new RightsService().load(account.personId, day, entryOf(session))
    const step = await readStep(session, rights)
    if (isOver(session, rights.strictestRoles, step, now)) {
      await Session.query().where('id', session.id).delete()
      return null
    }

    if (isUsed && session.lastSeenAt.plus(LAST_SEEN_PRECISION) <= now) {
      await Session.query().where('id', session.id).update({ lastSeenAt: now.toJSDate() })
    }
    return { session, account, rights, step }
  }

  /**
   * Lists the open sessions, without those that wait for a code
   */
  async list(accountId: string, now: DateTime = DateTime.now()) {
    const sessions = await Session.query()
      .where({ accountId })
      .whereNotNull('verifiedAt')
      .preload('account')
      .orderBy('lastSeenAt', 'desc')
    if (sessions.length === 0) return []

    const { personId } = sessions[0].account
    const day = today(undefined, now)
    const { strictestRoles } = await new RightsService().load(personId, day, ANY_ENTRY)
    return sessions.filter((session) => !isOver(session, strictestRoles, 'done', now))
  }

  /**
   * Closes the session at the request of the person who uses it. Closing one
   * that is already gone does nothing. Returns the provider that opened it: the person may
   * still be signed in there. Another session than the one opened at "openedAt" stays: "other".
   */
  async signOut(
    token: string,
    source: Source,
    openedAt?: string
  ): Promise<{ providerId: string | null } | 'other' | null> {
    return db.transaction(async (trx) => {
      const session = await Session.query({ client: trx })
        .where('tokenHash', hashToken(token))
        .preload('account')
        .preload('externalIdentity')
        .forUpdate()
        .first()
      if (!session) return null
      const isOther =
        openedAt && DateTime.fromISO(openedAt).toMillis() !== session.createdAt.toMillis()
      if (isOther) return 'other'

      await session.delete()
      const { personId } = session.account
      const entry = { personId, actorId: personId, source }
      await new SecurityLog().record({ kind: 'signed_out', ...entry }, trx)
      return { providerId: session.externalIdentity?.providerId ?? null }
    })
  }

  /**
   * Remembers that the person has just proved who they are
   */
  async prove(id: string) {
    await Session.query().where({ id }).update({ provedAt: DateTime.now().toJSDate() })
  }

  async close(accountId: string, id: string, trx?: TransactionClientContract) {
    const [closed] = await Session.query({ client: trx }).where({ accountId, id }).delete()
    if (Number(closed) === 0) throw new SessionNotFound()
  }

  async closeToken(token: string) {
    await Session.query().where('tokenHash', hashToken(token)).delete()
  }

  /**
   * Used when the account may be in other hands: the secret addresses of its
   * calendars end too, because one of them can come from somebody else.
   */
  async closeAll(accountId: string, except?: string, trx?: TransactionClientContract) {
    const query = Session.query({ client: trx }).where({ accountId })
    if (except) query.whereNot('id', except)
    await query.delete()
    await CalendarAddress.query({ client: trx }).where({ accountId }).delete()
  }
}
