import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import SendRecordNoticeJob from '#jobs/send_record_notice_job'
import Measure from '#models/measure'
import NotebookEntry from '#models/notebook_entry'
import { findAddresses, findGuardians } from '#services/absences/warn_families'
import { nextMorning } from '#services/disconnection'
import Mailer from '#services/mailer'
import { inTransaction } from '#services/queue_service'

/**
 * Tells the families that something new waits for them: once for each guardian, whatever the
 * number of children and of news. A word that asks for no signature is only read in Gadia. Nothing
 * leaves at night.
 */
export async function warnOfRecords() {
  if (nextMorning()) return { warned: 0 }
  const now = DateTime.now()
  return db.transaction(async (trx) => {
    const due = <Query extends { whereNull(column: string): any }>(query: Query) =>
      query.whereNull('warnedAt').where('shownFrom', '<=', now.toJSDate()).forUpdate().skipLocked()
    const measures: Measure[] = await due(Measure.query({ client: trx }))
    const entries: NotebookEntry[] = await due(
      NotebookEntry.query({ client: trx }).where('needsSignature', true)
    )
    const rows = [...measures, ...entries]
    if (rows.length === 0) return { warned: 0 }
    for (const row of rows) await row.merge({ warnedAt: now }).save()
    if (!new Mailer().isReady) return { warned: 0 }
    const pupilIds = [...new Set(rows.map(({ pupilId }) => pupilId))]
    const links = await findGuardians(pupilIds, trx)
    const addresses = await findAddresses(
      links.map(({ guardianId }) => guardianId),
      trx
    )
    for (const recipientId of addresses.keys())
      await SendRecordNoticeJob.dispatch({ recipientId, pupilIds }).with(inTransaction(trx))
    return { warned: addresses.size }
  })
}

/**
 * Finds the address of somebody who still follows one of these pupils when the mail leaves
 */
export async function addressOf(
  recipientId: string,
  pupilIds: string[],
  client: QueryClientContract
): Promise<string | null> {
  const links = await findGuardians(pupilIds, client)
  if (!links.some(({ guardianId }) => guardianId === recipientId)) return null
  const addresses = await findAddresses([recipientId], client)
  return addresses.get(recipientId) ?? null
}
