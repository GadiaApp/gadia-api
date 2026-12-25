import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import { isWork } from '#contracts/rights'
import { RightMissing } from '#exceptions/rights_exceptions'
import Account from '#models/account'
import Delegation from '#models/delegation'
import { activeOn } from '#services/calendar'
import RightsService from '#services/rights_service'
import { rolesOf } from '#services/role_service'

const ACTION = 'family_account.manage'

/**
 * Who gave a code, and thanks to which loan
 */
export interface CodeOrigin {
  issuedBy: string | null
  delegationId: string | null
}

/**
 * Finds the loan of the accounts that is open between two people.
 */
export async function findLoan(
  lenderId: string,
  borrowerId: string,
  day: string,
  client: QueryClientContract
): Promise<string> {
  const loan = await activeOn(Delegation.query({ client }), day)
    .where({ lenderId, borrowerId })
    .whereNull('revokedAt')
    .whereHas('actions', (actions) => actions.where('action', ACTION))
    .first()
  if (!loan) throw new RightMissing()
  return loan.id
}

/**
 * Tells whether a code can still be used. It stops with the right behind it:
 * whoever printed the sheet could have kept a copy. A loan that only comes to
 * its end was not taken back: the families may already have their sheets.
 */
export async function isStillTrusted(
  { issuedBy, delegationId }: CodeOrigin,
  day: string,
  client: QueryClientContract
): Promise<boolean> {
  if (!issuedBy) return true
  if (await isDisabled(issuedBy, client)) return false
  if (!delegationId) return managesAccounts(issuedBy, day, client)

  const loan = await Delegation.query({ client }).where('id', delegationId).firstOrFail()
  if (loan.revokedAt || (await isDisabled(loan.lenderId, client))) return false
  const roles = await rolesOf(issuedBy, day, client)
  return roles.some(isWork) && managesAccounts(loan.lenderId, day, client)
}

async function isDisabled(personId: string, client: QueryClientContract) {
  const query = Account.query({ client }).where({ personId, status: 'disabled' })
  return (await query.first()) !== null
}

async function managesAccounts(personId: string, day: string, client: QueryClientContract) {
  const grants = await new RightsService().workGrants(personId, day, client)
  return grants.some(({ action }) => action === ACTION)
}
