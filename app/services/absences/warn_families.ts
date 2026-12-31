import { DateTime } from 'luxon'
import type { QueryClientContract, TransactionClientContract } from '@adonisjs/lucid/types/database'
import { RecipientsChanged } from '#exceptions/attendance_exceptions'
import SendFamilyNoticeJob from '#jobs/send_family_notice_job'
import type Absence from '#models/absence'
import AbsenceNotice from '#models/absence_notice'
import Account from '#models/account'
import Guardianship from '#models/guardianship'
import { namePupils } from '#services/attendance/pupils'
import { activeOn, today } from '#services/calendar'
import { nextMorning } from '#services/disconnection'
import Mailer from '#services/mailer'
import { byName, describeName } from '#services/names'
import { inTransaction } from '#services/queue_service'

/**
 * Those who can explain an absence. The others see it when they sign in.
 */
export async function findGuardians(pupilIds: string[], client: QueryClientContract) {
  const query = Guardianship.query({ client })
    .whereIn('pupilId', pupilIds)
    .where('access', 'full')
    .preload('guardian')
  return activeOn(query, today())
}

/**
 * Finds the address that each person has chosen and checked. Without an account that opens, a
 * mail would send them to a door that stays closed.
 */
export async function findAddresses(personIds: string[], client: QueryClientContract) {
  const accounts = await Account.query({ client })
    .whereIn('personId', personIds)
    .where('status', 'active')
    .whereNotNull('recoveryEmail')
    .whereNotNull('recoveryEmailVerifiedAt')
  return new Map(accounts.map(({ personId, recoveryEmail }) => [personId, recoveryEmail!]))
}

/**
 * Finds the last time that somebody was warned of each absence, in Gadia or with a letter
 */
export async function lastNoticesOf(absenceIds: string[], client: QueryClientContract) {
  const rows = await AbsenceNotice.query({ client })
    .whereIn('absenceId', absenceIds)
    .orderBy('createdAt')
  const letters = await client
    .from('letter_absences')
    .join('letters', 'letters.id', 'letter_absences.letter_id')
    .whereIn('absence_id', absenceIds)
    .select('absence_id', 'letters.created_at')
  const written = letters.map((row) => ({
    absenceId: row.absence_id as string,
    createdAt: DateTime.fromJSDate(row.created_at),
  }))
  return new Map(
    [...rows, ...written]
      .toSorted((one, other) => one.createdAt.toMillis() - other.createdAt.toMillis())
      .map(({ absenceId, createdAt }) => [absenceId, createdAt])
  )
}

/**
 * Tells who would be warned, once for each person, and when. It gives no address.
 */
export async function previewNotices(rows: Absence[], client: QueryClientContract) {
  const pupilIds = [...new Set(rows.map(({ pupilId }) => pupilId))]
  const links = await findGuardians(pupilIds, client)
  const people = new Map(links.map(({ guardian }) => [guardian.id, guardian]))
  const isReady = new Mailer().isReady
  const addresses = isReady ? await findAddresses([...people.keys()], client) : new Map()
  const warned = await lastNoticesOf(
    rows.map(({ id }) => id),
    client
  )
  const reached = new Set(links.map(({ pupilId }) => pupilId))
  const alone = pupilIds.filter((id) => !reached.has(id))
  const names = await namePupils(alone, today(), client)
  return {
    recipients: [...people.values()]
      .map((person) => ({ ...describeName(person), isMailed: addresses.has(person.id) }))
      .sort(byName),
    withoutRecipient: [...names.values()].sort(byName),
    alreadyWarned: warned.size,
    sentAt: nextMorning()?.toUTC().toISO() ?? null,
  }
}

/**
 * Warns the guardians of these pupils. They are the people who were read before: somebody can
 * have gained or lost their access since. A second identical request finds other versions, and
 * warns nobody twice.
 */
export async function warnFamilies(
  rows: Absence[],
  recipients: string[],
  senderId: string,
  trx: TransactionClientContract
) {
  const shown = await previewNotices(rows, trx)
  const isSame =
    shown.recipients.length === recipients.length &&
    shown.recipients.every(({ id }) => recipients.includes(id))
  if (!isSame) throw new RecipientsChanged()
  const mailed = new Map(shown.recipients.map(({ id, isMailed }) => [id, isMailed]))
  const links = await findGuardians(
    rows.map(({ pupilId }) => pupilId),
    trx
  )
  const notices = rows.flatMap(({ id: absenceId, pupilId }) =>
    links
      .filter((link) => link.pupilId === pupilId)
      .map(({ guardianId }) => ({
        ...{ absenceId, recipientId: guardianId, senderId },
        isMailed: mailed.get(guardianId)!,
      }))
  )
  await AbsenceNotice.createMany(notices, { client: trx })
  for (const row of rows) await row.merge({ version: row.version + 1 }).save()

  for (const [recipientId, isMailed] of mailed) {
    if (!isMailed) continue
    const absenceIds = notices
      .filter((notice) => notice.recipientId === recipientId)
      .map(({ absenceId }) => absenceId)
    await SendFamilyNoticeJob.plan({ recipientId, absenceIds }).with(inTransaction(trx))
  }
}

/**
 * Finds the address of somebody who still has to be warned: the absence can be voided and the
 * access withdrawn before the mail leaves.
 */
export async function addressToWarn(
  recipientId: string,
  absenceIds: string[],
  client: QueryClientContract
): Promise<string | null> {
  const pupils = await client
    .from('absences')
    .whereIn('id', absenceIds)
    .whereNull('voided_at')
    .select('pupil_id')
  const links = await findGuardians(
    pupils.map((row) => row.pupil_id as string),
    client
  )
  if (!links.some(({ guardianId }) => guardianId === recipientId)) return null
  const addresses = await findAddresses([recipientId], client)
  return addresses.get(recipientId) ?? null
}
