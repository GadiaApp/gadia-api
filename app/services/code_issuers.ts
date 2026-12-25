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
  usesOwnRight: boolean
  delegationIds: string[]

  /**
   * For the person who gave the code and for each lender: one of these roles is
   * enough
   */
  roleIds: string[]
}

interface GivenCode extends CodeRights {
  issuedBy: string | null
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
 * Lists the roles that give a right to a person. Those on the whole school hide
 * the one that is limited to some levels: it may not cover the same people.
 */
export async function findRoles(
  personId: string,
  right: Action,
  day: string,
  client: QueryClientContract
): Promise<string[]> {
  const held = await activeOn(StaffRole.query({ client }), day)
    .where({ personId })
    .preload('levels')
  const giving = held.filter(({ role }) =>
    grantsOf(personId, [{ role, levelIds: null }], new Set()).some(({ action }) => action === right)
  )
  const whole = giving.filter(({ levels }) => levels.length === 0)
  return (whole.length > 0 ? whole : giving).map(({ id }) => id)
}

/**
 * Tells whether a code can still be used. It stops with any right behind it:
 * whoever printed the sheet could have kept a copy. A loan that only comes to
 * its end was not taken back: the families may already have their sheets.
 */
export async function isStillTrusted(
  { issuedBy, usesOwnRight, delegationIds, roleIds }: GivenCode,
  client: QueryClientContract
): Promise<boolean> {
  if (!issuedBy) return true
  if (!usesOwnRight && delegationIds.length === 0) return false

  const held = await rolesOf(issuedBy, today(), client)
  const loans = await Delegation.query({ client })
    .whereIn('id', delegationIds)
    .whereNull('revokedAt')
  if (!held.some(isWork) || loans.length < delegationIds.length) return false

  const holders = loans.map(({ lenderId }) => lenderId)
  if (usesOwnRight) holders.push(issuedBy)
  const disabled = await Account.query({ client })
    .whereIn('personId', [issuedBy, ...holders])
    .where('status', 'disabled')
    .first()
  if (disabled) return false

  const kept = await activeOn(StaffRole.query({ client }), today()).whereIn('id', roleIds)
  return holders.every((holder) => kept.some(({ personId }) => personId === holder))
}
