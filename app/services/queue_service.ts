import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { knex } from '@adonisjs/queue/drivers/knex_adapter'

/**
 * Creates a job inside a transaction: it exists only if the transaction is
 * committed.
 *
 *   await MyJob.dispatch(payload).with(inTransaction(trx))
 */
export function inTransaction(trx: TransactionClientContract) {
  return knex(trx.knexClient)
}
