import type { HttpContext } from '@adonisjs/core/http'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { SecurityEventKind, Target } from '#contracts/logs'
import type { Action } from '#contracts/rights'
import { readAuthor } from '#services/managed_change'
import SecurityLog from '#services/security_log'
import { changeStructure } from '#services/structure_change'

interface Change<Result> {
  /**
   * Null when the change is about several rows
   */
  id: string | null
  event: SecurityEventKind

  /**
   * What the log keeps in words
   */
  detail: string
  result: Result
}

/**
 * Writes a change of the displays or of the alerts, with who did it in both logs,
 * or nothing at all.
 */
export async function changeDisplays<Result>(
  ctx: HttpContext,
  { action, kind }: { action: Action; kind: Target['kind'] },
  write: (trx: TransactionClientContract) => Promise<Change<Result>>
): Promise<Result> {
  const { result } = await changeStructure(
    ctx,
    async (trx) => {
      const { event, detail, ...change } = await write(trx)
      const entry = { kind: event, personId: null, detail, ...readAuthor(ctx) }
      await new SecurityLog().record(entry, trx)
      return change
    },
    undefined,
    { action, kind }
  )
  return result
}
