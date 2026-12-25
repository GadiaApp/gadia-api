import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Action, Grant } from '#contracts/rights'
import { LastingGain } from '#exceptions/structure_exceptions'
import Group from '#models/group'
import Teaching from '#models/teaching'
import type { Rights } from '#services/rights_service'

export const isLent = ({ lentBy }: Grant) => lentBy !== null

/**
 * Tells that a person only has a right through a loan
 */
export const isOnlyLent = (rights: Rights, action: Action) => rights.of(action).every(isLent)

/**
 * Refuses to put a pupil, with a lent right, in a class or group that the
 * borrower reaches with their own rights: they would keep this pupil after the
 * end of the loan.
 */
export async function refuseLastingGain(
  rights: Rights,
  group: Group,
  client: TransactionClientContract
) {
  const isInOwnLevels = group.levelId !== null && rights.ownLevelIds.includes(group.levelId)
  const teaching = await Teaching.query({ client })
    .where({ teacherId: rights.personId })
    .where((open) => open.whereNull('endsOn').orWhere('endsOn', '>=', rights.day))
    .whereHas('course', (course) =>
      course.whereHas('groups', (link) => link.where('groups.id', group.id))
    )
    .first()
  if (isInOwnLevels || teaching) throw new LastingGain(group.id)
}
