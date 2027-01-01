import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Action, Grant } from '#contracts/rights'
import { PersonOutOfReach } from '#exceptions/management_exceptions'
import Person from '#models/person'
import PersonScope from '#services/person_scope'
import type { Rights } from '#services/rights_service'

/**
 * Locks some pupils whose next year a person prepares. Nobody does it for their own family.
 */
export async function lockOwnPupils(
  pupilIds: string[],
  rights: Rights,
  trx: TransactionClientContract,
  action: Action = 'pupil.enrol'
): Promise<Map<string, Grant>> {
  await Person.query({ client: trx }).whereIn('id', pupilIds).orderBy('id').forUpdate()
  const grants = await rights.explainEach(action, pupilIds, trx)
  const scope = new PersonScope(rights, trx)
  for (const id of pupilIds) {
    if (!grants.has(id)) throw new PersonOutOfReach(id)
    await scope.refuseFamily(id)
  }
  return grants
}
