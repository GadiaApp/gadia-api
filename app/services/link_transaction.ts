import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { LinkNotFound, OverlappingLink } from '#exceptions/people_exceptions'
import Person from '#models/person'

const REFUSALS: Record<string, new () => Error> = {
  '23P01': OverlappingLink,
  '23503': LinkNotFound,
}

/**
 * Writes the links of a pupil, or nothing at all. The pupil is locked: two
 * changes at the same time follow each other. Inside a transaction of the
 * caller, a refusal does not spoil the rest of it.
 */
export async function changeLinks<Result>(
  pupilId: string,
  write: (trx: TransactionClientContract) => Promise<Result>,
  outer?: TransactionClientContract
): Promise<Result> {
  try {
    return await (outer ?? db).transaction(async (trx: TransactionClientContract) => {
      const pupil = await Person.query({ client: trx }).where('id', pupilId).forUpdate().first()
      if (!pupil) throw new LinkNotFound()
      return write(trx)
    })
  } catch (error) {
    const Refusal = REFUSALS[(error as { code?: string }).code ?? '']
    if (Refusal) throw new Refusal()
    throw error
  }
}
