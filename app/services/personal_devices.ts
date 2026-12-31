import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { DeviceTooLate } from '#exceptions/sign_in_exceptions'
import Session from '#models/session'
import KnownDevices from '#services/known_devices'
import { hashToken, newToken } from '#services/secret'

/**
 * Time to answer after coming in
 */
const ANSWER_WAIT = { minutes: 10 }

const isLate = ({ createdAt }: Session) => createdAt.plus(ANSWER_WAIT) <= DateTime.now()

/**
 * Reads what this person said of this browser, or null
 */
async function readAnswer(
  accountId: string,
  device: string | null,
  client?: TransactionClientContract
): Promise<boolean | null> {
  if (!device) return null
  const row = await (client ?? db)
    .from('known_devices')
    .where({ account_id: accountId, device_hash: hashToken(device) })
    .first()
  return row?.is_personal ?? null
}

/**
 * Tells whether to open a long session. A provider does not say where the person is, so a
 * browser is shared until they say otherwise.
 */
export async function isPersonalDevice(
  accountId: string,
  device: string | null,
  client?: TransactionClientContract
): Promise<boolean> {
  return (await readAnswer(accountId, device, client)) === true
}

/**
 * Tells whether to ask: once for each person on each browser that comes from a provider
 */
export async function isDeviceUnknown(session: Session, device: string | null): Promise<boolean> {
  if (!session.externalIdentityId || isLate(session)) return false
  return (await readAnswer(session.accountId, device)) === null
}

/**
 * Keeps the answer, and returns the token of the browser.
 */
export async function answerDevice(
  session: Session,
  device: string | null,
  isPersonal: boolean
): Promise<string> {
  const { id, accountId, externalIdentityId } = session
  if (!externalIdentityId || isLate(session)) throw new DeviceTooLate()
  return db.transaction(async (trx) => {
    const devices = new KnownDevices()
    const token = device && (await devices.exists(device, trx)) ? device : newToken()
    await devices.remember(accountId, token, trx)
    await trx
      .from('known_devices')
      .where({ account_id: accountId, device_hash: hashToken(token) })
      .update({ is_personal: isPersonal })
    await Session.query({ client: trx }).where({ id }).update({ isShared: !isPersonal })
    return token
  })
}
