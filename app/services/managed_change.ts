import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Author } from '#contracts/logs'
import { PersonRefused } from '#exceptions/management_exceptions'
import { readSource } from '#services/request_source'

export function readAuthor(ctx: HttpContext): Author {
  return { actorId: ctx.signedIn.account.personId, source: readSource(ctx) }
}

/**
 * Runs a change on people in a transaction. A refusal is logged with the
 * identifier of the person it is about.
 */
export async function changePeople<Result>(
  ctx: HttpContext,
  change: (trx: TransactionClientContract) => Promise<Result>
): Promise<Result> {
  try {
    return await db.transaction(change)
  } catch (error) {
    if (error instanceof PersonRefused) ctx.accessed({ kind: 'person', id: error.personId }, [])
    throw error
  }
}
