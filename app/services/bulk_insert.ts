import type { LucidModel, ModelAttributes } from '@adonisjs/lucid/types/model'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'

const ROWS_PER_QUERY = 500

/**
 * Inserts many rows with a few queries. The hooks of the model do not run:
 * identifiers must be given.
 */
export async function bulkInsert<Model extends LucidModel>(
  model: Model,
  rows: Partial<ModelAttributes<InstanceType<Model>>>[],
  trx: TransactionClientContract
) {
  model.boot()
  const now = new Date()
  const dates = model.$hasColumn('updatedAt')
    ? { createdAt: now, updatedAt: now }
    : { createdAt: now }
  const columns = rows.map((row) =>
    Object.fromEntries(
      Object.entries({ ...dates, ...row }).map(([name, value]) => [
        model.$getColumn(name)!.columnName,
        value,
      ])
    )
  )
  for (let start = 0; start < columns.length; start += ROWS_PER_QUERY) {
    await trx.table(model.table).multiInsert(columns.slice(start, start + ROWS_PER_QUERY))
  }
}
