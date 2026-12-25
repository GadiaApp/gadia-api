import { DateTime } from 'luxon'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import { type Action, grantsOf, isWork } from '#contracts/rights'
import { RightMissing } from '#exceptions/rights_exceptions'
import Account from '#models/account'
import Delegation from '#models/delegation'
import StaffRole from '#models/staff_role'
import { activeOn, today } from '#services/calendar'
import { rolesOf } from '#services/role_service'

const ACCOUNTS = 'family_account.manage'

/**
 * The rights that were needed to give a code to somebody
 */
export interface CodeRights {
  ownRight: Action | null
  delegationIds: string[]
}

interface GivenCode extends CodeRights {
  issuedBy: string | null
  createdAt: DateTime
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
    .whereHas('actions', (actions) => actions.where('action', ACCOUNTS))
    .first()
  if (!loan) throw new RightMissing()
  return loan.id
}

/**
 * Tells whether a code can still be used. It stops with any right behind it:
 * whoever printed the sheet could have kept a copy. A loan that only comes to
 * its end was not taken back: the families may already have their sheets.
 */
export async function isStillTrusted(
  { issuedBy, ownRight, delegationIds, createdAt }: GivenCode,
  client: QueryClientContract
): Promise<boolean> {
  if (!issuedBy) return true
  if (!ownRight && delegationIds.length === 0) return false
  if (await isDisabled(issuedBy, client)) return false
  if (ownRight && !(await hasKept(ownRight, issuedBy, createdAt, client))) return false
  if (delegationIds.length === 0) return true

  const roles = await rolesOf(issuedBy, today(), client)
  if (!roles.some(isWork)) return false
  const loans = await Delegation.query({ client })
    .whereIn('id', delegationIds)
    .whereNull('revokedAt')
  if (loans.length < delegationIds.length) return false
  for (const { lenderId } of loans) {
    if (await isDisabled(lenderId, client)) return false
    if (!(await hasKept(ACCOUNTS, lenderId, createdAt, client))) return false
  }
  return true
}

async function isDisabled(personId: string, client: QueryClientContract) {
  const query = Account.query({ client }).where({ personId, status: 'disabled' })
  return (await query.first()) !== null
}

/**
 * Tells whether a role held when the code was given still gives this right. A
 * role given since then can be narrower, and does not bring old codes back.
 */
async function hasKept(
  right: Action,
  personId: string,
  since: DateTime,
  client: QueryClientContract
) {
  const kept = await activeOn(StaffRole.query({ client }), today())
    .where({ personId })
    .where('startsOn', '<=', today(undefined, since))
    .where('createdAt', '<=', since.toJSDate())
  const roles = kept.map(({ role }) => ({ role, levelIds: null }))
  return grantsOf(personId, roles, new Set()).some(({ action }) => action === right)
}
