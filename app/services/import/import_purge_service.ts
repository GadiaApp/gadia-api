import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Import, { OPEN_STATES } from '#models/import'

export async function erasePreview(importIds: string[], client: TransactionClientContract) {
  await client.from('import_items').whereIn('import_id', importIds).delete()
}

/**
 * Erases all that an import says about people.
 */
export async function eraseContent(importIds: string[], client: TransactionClientContract) {
  await erasePreview(importIds, client)
  await client.from('import_decisions').whereIn('import_id', importIds).delete()
  await client.from('import_files').whereIn('import_id', importIds).delete()
}

/**
 * Ends the imports left aside, with their files. Returns how many.
 */
export async function closeOldImports(now: DateTime, client: TransactionClientContract) {
  const old = await Import.query({ client })
    .whereIn('state', [...OPEN_STATES])
    .where('expiresAt', '<=', now.toJSDate())
    .forUpdate()
  const ids = old.map(({ id }) => id)
  await eraseContent(ids, client)
  for (const row of old) await row.merge({ state: 'expired' }).save()
  return ids.length
}

export default class ImportPurgeService {
  async run(now: DateTime = DateTime.now()): Promise<number> {
    return db.transaction((trx) => closeOldImports(now, trx))
  }
}
