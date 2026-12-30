import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { LastAdmin } from '#exceptions/management_exceptions'

/**
 * Any constant works, as long as nothing else uses it
 */
export const ADMIN_LOCK = 4_711_002

/**
 * Someone who can sign in today without any provider, and whose role has no last day: a
 * provider that fails must leave somebody to repair the settings
 */
const LASTING_ADMIN = `
  select exists (
    select from staff_roles
    join accounts on accounts.person_id = staff_roles.person_id and accounts.status = 'active'
      and accounts.password_hash is not null
    where role = 'admin' and starts_on <= ? and ends_on is null
  ) as found
`

async function hasLastingAdmin(day: string, trx: TransactionClientContract): Promise<boolean> {
  const { rows } = await trx.rawQuery(LASTING_ADMIN, [day])
  return rows[0].found
}

/**
 * Refuses a change that would leave the school without any administrator. Two
 * changes at the same time follow each other: the second one sees the first.
 */
export async function keepAnAdmin(
  day: string,
  trx: TransactionClientContract,
  change: () => Promise<unknown>
) {
  await trx.rawQuery('select pg_advisory_xact_lock(?)', [ADMIN_LOCK])
  const hadOne = await hasLastingAdmin(day, trx)
  await change()
  if (hadOne && !(await hasLastingAdmin(day, trx))) throw new LastAdmin()
}
