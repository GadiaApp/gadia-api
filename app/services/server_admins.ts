import db from '@adonisjs/lucid/services/db'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import { SERVER } from '#contracts/logs'
import Account from '#models/account'
import AccountService from '#services/account_service'
import ActivationService from '#services/activation_service'
import { activeOn } from '#services/calendar'
import { ADMIN_LOCK } from '#services/last_admin'
import PersonService from '#services/person_service'
import StaffRoleService from '#services/staff_role_service'

interface NewAdmin {
  firstName: string
  lastName: string
}

/**
 * Lists the accounts of the administrators of a day, disabled ones included
 */
export async function listAdmins(day: string, client: QueryClientContract = db.connection()) {
  return Account.query({ client })
    .whereIn(
      'personId',
      activeOn(client.from('staff_roles').where('role', 'admin'), day).select('person_id')
    )
    .orderBy('login')
}

/**
 * Creates an administrator from the server, with a code to choose a password.
 * Returns nothing when the school has one already, unless "evenIfOne" is given.
 * Someone who has not used their code yet counts: a new code is enough.
 */
export async function createAdmin(person: NewAdmin, day: string, evenIfOne: boolean) {
  return db.transaction(async (trx) => {
    await trx.rawQuery('select pg_advisory_xact_lock(?)', [ADMIN_LOCK])
    const admins = await listAdmins(day, trx)
    if (!evenIfOne && admins.some(({ status }) => status !== 'disabled')) return null

    const personId = await new PersonService(SERVER, trx).findOrCreate({ person })
    const role = { personId, role: 'admin' as const, levelIds: [], from: day, until: null }
    await new StaffRoleService(SERVER, null, day, trx).give(role)
    const [account] = await new AccountService().create([personId], trx)
    const [{ login, code }] = await new ActivationService().issue([account.id], SERVER, trx)
    return { login, code }
  })
}
