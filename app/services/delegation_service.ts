import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { type Action, isLendable, isWork } from '#contracts/rights'
import { InvalidLinkDates } from '#exceptions/people_exceptions'
import {
  BorrowerRefused,
  DelegationNotFound,
  RightNotLendable,
  RightNotOwned,
} from '#exceptions/rights_exceptions'
import Delegation from '#models/delegation'
import RightsService from '#services/rights_service'
import { rolesOf } from '#services/role_service'

interface Loan {
  lenderId: string
  borrowerId: string
  actions: Action[]
  from: string
  until: string
}

export default class DelegationService {
  /**
   * Lends some rights to a colleague. What they give is computed each day from
   * the links of the lender: they stop as soon as the lender loses them.
   */
  async lend(loan: Loan, outer?: TransactionClientContract): Promise<Delegation> {
    const { lenderId, borrowerId, from, until } = loan
    const actions = [...new Set(loan.actions)]
    if (until < from) throw new InvalidLinkDates()
    if (actions.length === 0 || !actions.every(isLendable)) throw new RightNotLendable()

    return (outer ?? db).transaction(async (trx: TransactionClientContract) => {
      const owned = await new RightsService().workGrants(lenderId, from, trx)
      const isOwned = (action: Action) => owned.some((grant) => grant.action === action)
      if (!actions.every(isOwned)) throw new RightNotOwned()

      const roles = await rolesOf(borrowerId, from, trx)
      if (borrowerId === lenderId || !roles.some(isWork)) throw new BorrowerRefused()

      const dates = { startsOn: from, endsOn: until }
      const delegation = await Delegation.create(
        { lenderId, borrowerId, ...dates },
        { client: trx }
      )
      await trx
        .table('delegation_actions')
        .multiInsert(actions.map((action) => ({ delegation_id: delegation.id, action })))
      return delegation
    })
  }

  /**
   * Takes the rights back at once.
   */
  async revoke(id: string, lenderId: string, trx?: TransactionClientContract) {
    const delegation = await Delegation.query({ client: trx })
      .where({ id, lenderId })
      .whereNull('revokedAt')
      .first()
    if (!delegation) throw new DelegationNotFound()
    return delegation.merge({ revokedAt: DateTime.now() }).save()
  }
}
