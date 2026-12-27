import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import Enrolment from '#models/enrolment'
import { groupBy } from '#services/group_by'
import type { SharesPupils } from '#services/occurrences/clashes'

/**
 * Tells whether classes or groups have a pupil in common on a day. Each group is
 * read once for each day.
 */
export async function loadSharing(
  groupIds: string[],
  client: QueryClientContract
): Promise<SharesPupils> {
  const enrolments = await Enrolment.query({ client }).whereIn('groupId', [...new Set(groupIds)])
  const byGroup = groupBy(enrolments, ({ groupId }) => groupId)
  const known = new Map<string, Set<string>>()
  const pupilsOf = (id: string, day: string) => {
    const key = `${id} ${day}`
    const found = known.get(key)
    if (found) return found
    const active = byGroup(id).filter(
      ({ startsOn, endsOn }) => startsOn <= day && (endsOn === null || endsOn >= day)
    )
    const pupils = new Set(active.map(({ pupilId }) => pupilId))
    known.set(key, pupils)
    return pupils
  }
  return (first, second, day) => {
    if (first.some((id) => second.includes(id))) return true
    return first.some((one) => {
      const pupils = pupilsOf(one, day)
      return second.some((other) => !pupils.isDisjointFrom(pupilsOf(other, day)))
    })
  }
}
