import type { HttpContext } from '@adonisjs/core/http'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { ReferenceNotFound } from '#exceptions/structure_exceptions'
import { changeStructure } from '#services/structure_change'

/**
 * Writes a part of a timetable with its line in the log, which names the
 * timetable.
 */
export function changeTimetable<Result extends { id: string }>(
  ctx: HttpContext,
  write: (trx: TransactionClientContract) => Promise<Result>,
  id?: string
) {
  const logged = { action: 'timetable.build', kind: 'timetable', id } as const
  return changeStructure(ctx, write, ReferenceNotFound, logged)
}
