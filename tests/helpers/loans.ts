import type { Action } from '#contracts/rights'
import DelegationService from '#services/delegation_service'

/**
 * Lends rights from the school day of the tests, for two weeks
 */
export function lendRights(lenderId: string, borrowerId: string, ...actions: Action[]) {
  return new DelegationService().lend({
    lenderId,
    borrowerId,
    actions,
    from: '2026-10-01',
    until: '2026-10-15',
    source: null,
  })
}
