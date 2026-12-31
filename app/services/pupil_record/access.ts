import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Action, Grant } from '#contracts/rights'
import { OwnFamily } from '#exceptions/management_exceptions'
import { PupilNotFound } from '#exceptions/rights_exceptions'
import FamilyService from '#services/family_service'
import { isOwnLesson } from '#services/roll_calls/reach'
import type { Rights } from '#services/rights_service'

/**
 * Checks that somebody can act on all these pupils, and tells with which rights. A teacher does it
 * for a child of theirs who is in their own class; with a right of the school, a colleague does.
 */
export async function openPupils(
  action: Action,
  pupilIds: string[],
  rights: Rights,
  trx: TransactionClientContract
): Promise<Grant[]> {
  const grants = await rights.explainEach(action, pupilIds, trx, isOwnLesson)
  const left = pupilIds.filter((id) => !grants.has(id))
  for (const [id, grant] of await rights.explainEach(action, left, trx)) grants.set(id, grant)
  if (grants.size < pupilIds.length) throw new PupilNotFound()
  const others = [...grants].filter(([, grant]) => !isOwnLesson(grant)).map(([id]) => id)
  await refuseOwnFamily(others, rights, trx)
  return [...new Set(grants.values())]
}

export async function refuseOwnFamily(
  pupilIds: string[],
  rights: Rights,
  trx: TransactionClientContract
) {
  if (pupilIds.length === 0) return
  const family = await new FamilyService(trx).relativesOf(rights.personId)
  const relative = pupilIds.find((id) => id === rights.personId || family.has(id))
  if (relative) throw new OwnFamily(relative)
}

/**
 * The person and their family: a list leaves them out
 */
export async function kinOf(
  rights: Rights,
  client: ConstructorParameters<typeof FamilyService>[0]
) {
  const family = await new FamilyService(client).relativesOf(rights.personId)
  return family.add(rights.personId)
}
