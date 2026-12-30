import { type Action, isLendable } from '#contracts/rights'
import Delegation from '#models/delegation'
import Person from '#models/person'
import { activeOn } from '#services/calendar'
import { matchShownNames } from '#services/name_search'
import { byName, describeName } from '#services/names'
import type { Rights } from '#services/rights_service'
import RightsService from '#services/rights_service'

const MAX_COLLEAGUES = 50

/**
 * Shows a person their loans, and to whom they can lend.
 */
export default class LoanDirectory {
  constructor(private rights: Rights) {}

  /**
   * Lists the loans that are not over.
   */
  async list() {
    const { personId, day, entry } = this.rights
    const owned = await new RightsService().workGrants(personId, day, entry)
    const actions = new Set(owned.map(({ action }) => action))
    return {
      lendable: [...actions].filter(isLendable),
      given: await this.read('lenderId', 'borrower'),
      received: await this.read('borrowerId', 'lender'),
    }
  }

  /**
   * Finds those who work at the school today. Only their names are shown.
   */
  async colleagues(typed = '') {
    const { personId, day } = this.rights
    const query = Person.query()
      .whereNot('id', personId)
      .where((either) => {
        either.whereHas('staffRoles', (role) => activeOn(role, day))
        either.orWhereHas('teachings', (teaching) =>
          activeOn(teaching, day).whereHas('course', (course) =>
            course.whereHas('schoolYear', (year) =>
              year.where('startsOn', '<=', day).where('endsOn', '>=', day)
            )
          )
        )
      })
    matchShownNames(query, typed)
    const people = await query.orderBy('lastName').orderBy('firstName').limit(MAX_COLLEAGUES)
    return people.map(describeName).sort(byName)
  }

  private async read(side: 'lenderId' | 'borrowerId', other: 'lender' | 'borrower') {
    const { personId, day } = this.rights
    const loans = await Delegation.query()
      .where(side, personId)
      .whereNull('revokedAt')
      .where('endsOn', '>=', day)
      .preload(other)
      .preload('actions')
      .orderBy('startsOn')
      .orderBy('id')
    return loans.map((loan) => ({
      id: loan.id,
      person: describeName(loan[other]),
      actions: loan.actions.map(({ action }): Action => action),
      from: loan.startsOn,
      until: loan.endsOn,
    }))
  }
}
