import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Target } from '#contracts/logs'
import type { Action, Grant } from '#contracts/rights'
import DataAccess from '#models/data_access'

interface Refusal {
  personId: string
  action: Action
  target: Target | null
  targetId: string | null
}

/**
 * Log of those who read or change data about people
 */
export default class AccessLog {
  /**
   * Writes one line for each right used, however many pupils were shown. A
   * person who reads their own data leaves no line. A change gives its
   * transaction: both are written, or none.
   */
  async record(
    personId: string,
    target: Target,
    grants: Grant[],
    change?: TransactionClientContract
  ) {
    const used = new Map<string, Grant>()
    for (const grant of grants) {
      if (grant.scope.kind !== 'self') used.set(`${grant.action} ${grant.lentBy}`, grant)
    }
    await DataAccess.createMany(
      [...used.values()].map(({ action, lentBy }) => ({
        personId,
        lentBy,
        action,
        targetKind: target.kind,
        targetId: target.id,
        isRefused: false,
        isChange: change !== undefined,
      })),
      { client: change }
    )
  }

  async recordRefusal({ personId, action, target, targetId }: Refusal) {
    await DataAccess.create({
      personId,
      lentBy: null,
      action,
      targetKind: target?.kind ?? null,
      targetId,
      isRefused: true,
      isChange: false,
    })
  }
}
