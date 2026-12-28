import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Grant } from '#contracts/rights'
import { AbsenceChanged } from '#exceptions/attendance_exceptions'
import { AbsenceNotFound } from '#exceptions/day_exceptions'
import { OwnFamily } from '#exceptions/management_exceptions'
import Absence from '#models/absence'
import { lockPupils } from '#services/absences/refresh'
import FamilyService from '#services/family_service'
import type { Rights } from '#services/rights_service'

export interface AbsenceSeen {
  id: string
  version: number
}

/**
 * Opens the absences that somebody handles, all of them or none. Each one has to be as it was
 * read, and stays so until the end of the transaction. "used" gives the right for each pupil.
 */
export async function openSeen(
  seen: AbsenceSeen[],
  rights: Rights,
  trx: TransactionClientContract
): Promise<{ rows: Absence[]; used: Map<string, Grant> }> {
  const ids = seen.map(({ id }) => id)
  const read = () => Absence.query({ client: trx }).whereIn('id', ids)
  const known = await read()
  const pupilIds = [...new Set(known.map(({ pupilId }) => pupilId))]
  await lockPupils(pupilIds, trx)

  const used = await rights.explainEach('attendance.handle', pupilIds, trx)
  if (pupilIds.length === 0 || used.size < pupilIds.length) throw new AbsenceNotFound()
  const family = await new FamilyService(trx).relativesOf(rights.personId)
  const relative = pupilIds.find((id) => id === rights.personId || family.has(id))
  if (relative) throw new OwnFamily(relative)

  const versions = new Map(seen.map(({ id, version }) => [id, version]))
  const rows = await read()
  const isCurrent = (row: Absence) => row.voidedAt === null && row.version === versions.get(row.id)
  if (rows.length < ids.length || !rows.every(isCurrent)) throw new AbsenceChanged()
  return { rows, used }
}
