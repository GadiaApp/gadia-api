import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { type Action, isLendable, isWork } from '#contracts/rights'
import type { Source } from '#contracts/logs'
import { type Entry, GADIA } from '#contracts/sign_in'
import { InvalidLinkDates } from '#exceptions/people_exceptions'
import {
  BorrowerRefused,
  DelegationNotFound,
  LoanExists,
  RightNotLendable,
  RightNotOwned,
} from '#exceptions/rights_exceptions'
import Delegation from '#models/delegation'
import Person from '#models/person'
import { refusePast, yearAfter } from '#services/calendar'
import RightsService from '#services/rights_service'
import { rolesOf } from '#services/role_service'
import SecurityLog from '#services/security_log'

interface Loan {
  lenderId: string
  borrowerId: string
  actions: Action[]
  from: string
  until: string
  source: Source | null

  /**
   * How the lender came in: a Gadia account when it is missing
   */
  entry?: Entry
}

export default class DelegationService {
  constructor(private log = new SecurityLog()) {}

  /**
   * Lends from today at the earliest, and for a year at most.
   */
  async lendFrom(day: string, loan: Loan) {
    refusePast(loan.from, day)
    if (loan.until > yearAfter(loan.from)) throw new InvalidLinkDates()
    return this.lend(loan)
  }

  /**
   * Lends some rights to a colleague. What they give is computed each day from
   * the links of the lender: they stop as soon as the lender loses them.
   */
  async lend(loan: Loan, outer?: TransactionClientContract): Promise<Delegation> {
    const { lenderId, borrowerId, from, until, entry = GADIA } = loan
    const actions = [...new Set(loan.actions)]
    if (until < from) throw new InvalidLinkDates()
    if (actions.length === 0 || !actions.every(isLendable)) throw new RightNotLendable()

    return (outer ?? db).transaction(async (trx: TransactionClientContract) => {
      const both = Person.query({ client: trx }).whereIn('id', [lenderId, borrowerId])
      await both.orderBy('id').forUpdate()
      const owned = await new RightsService().workGrants(lenderId, from, entry, trx)
      const isOwned = (action: Action) => owned.some((grant) => grant.action === action)
      if (!actions.every(isOwned)) throw new RightNotOwned()

      const roles = await rolesOf(borrowerId, from, trx)
      if (borrowerId === lenderId || !roles.some(isWork)) throw new BorrowerRefused()

      await this.refuseSameLoan({ ...loan, actions }, trx)
      const dates = { startsOn: from, endsOn: until }
      const delegation = await Delegation.create(
        { lenderId, borrowerId, ...dates },
        { client: trx }
      )
      await trx
        .table('delegation_actions')
        .multiInsert(actions.map((action) => ({ delegation_id: delegation.id, action })))
      const people = { personId: borrowerId, actorId: lenderId }
      await this.log.record({ kind: 'right_lent', ...people, source: loan.source }, trx)
      return delegation
    })
  }

  /**
   * With two loans of the same right, taking one back would leave the other.
   */
  private async refuseSameLoan(loan: Loan, trx: TransactionClientContract) {
    const { lenderId, borrowerId, actions, from, until } = loan
    const same = await Delegation.query({ client: trx })
      .where({ lenderId, borrowerId })
      .whereNull('revokedAt')
      .where('startsOn', '<=', until)
      .where('endsOn', '>=', from)
      .whereIn(
        'id',
        trx.from('delegation_actions').whereIn('action', actions).select('delegation_id')
      )
      .first()
    if (same) throw new LoanExists()
  }

  /**
   * Takes the rights back at once.
   */
  async revoke(
    id: string,
    lenderId: string,
    source: Source | null,
    outer?: TransactionClientContract
  ) {
    await (outer ?? db).transaction(async (trx: TransactionClientContract) => {
      const delegation = await Delegation.query({ client: trx })
        .where({ id, lenderId })
        .whereNull('revokedAt')
        .forUpdate()
        .first()
      if (!delegation) throw new DelegationNotFound()

      await delegation.merge({ revokedAt: DateTime.now() }).save()
      const entry = { personId: delegation.borrowerId, actorId: lenderId, source }
      await this.log.record({ kind: 'right_returned', ...entry }, trx)
    })
  }
}
