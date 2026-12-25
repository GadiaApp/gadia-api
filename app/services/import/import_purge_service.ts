import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Import from '#models/import'

export async function eraseFiles(importIds: string[], client: TransactionClientContract) {
  await client.from('import_files').whereIn('import_id', importIds).delete()
}

/**
 * Ends the imports left aside, with their files. Returns how many.
 */
export async function closeOldImports(now: DateTime, client: TransactionClientContract) {
  const old = await Import.query({ client })
    .where('state', 'draft')
    .where('expiresAt', '<=', now.toJSDate())
    .forUpdate()
  const ids = old.map(({ id }) => id)
  await eraseFiles(ids, client)
  for (const row of old) await row.merge({ state: 'expired' }).save()
  return ids.length
}

export default class ImportPurgeService {
  async run(now: DateTime = DateTime.now()): Promise<number> {
    return db.transaction((trx) => closeOldImports(now, trx))
  }
}
