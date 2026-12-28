import { DateTime } from 'luxon'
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
 * A page that reads itself again leaves one line for this time
 */
const WATCHED_FOR = { hours: 1 }

interface Circumstances {
  change?: TransactionClientContract
  exportedRows?: number | null
}

/**
 * Log of those who read or change data about people
 */
export default class AccessLog {
  /**
   * Writes one line for each right used, however many pupils were shown. A
   * person who reads their own data leaves no line. A change gives its
   * transaction: both are written, or none. An export also tells how many lines
   * left.
   */
  async record(
    personId: string,
    target: Target,
    grants: Grant[],
    { change, exportedRows = null }: Circumstances = {}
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
        exportedRows,
      })),
      { client: change }
    )
  }

  /**
   * Same as "record", for a page that stays open and reads itself again every few seconds. The
   * line written less than an hour ago already tells it.
   */
  async recordWatched(personId: string, target: Target, grants: Grant[]) {
    const since = DateTime.now().minus(WATCHED_FOR).toJSDate()
    const query = DataAccess.query()
      .where({ personId, targetKind: target.kind, isRefused: false, isChange: false })
      .where('createdAt', '>', since)
    if (target.id) query.where('targetId', target.id)
    else query.whereNull('targetId')
    const lines = await query
    const isNew = ({ action, lentBy }: Grant) =>
      !lines.some((line) => line.action === action && line.lentBy === lentBy)
    await this.record(personId, target, grants.filter(isNew))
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
