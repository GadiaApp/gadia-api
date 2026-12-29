import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type { Grant } from '#contracts/rights'
import Teaching from '#models/teaching'
import { isLent } from '#services/lasting_gain'
import type { Rights } from '#services/rights_service'

/**
 * Lists the rights that allow to change a lesson. A role limited to some levels
 * covers a lesson when all its classes and groups are of these levels.
 */
export function grantsOver(rights: Rights, groups: { levelId: string | null }[]): Grant[] {
  return rights.of('timetable.change').filter(({ scope }) => {
    if (scope.kind !== 'school') return false
    const { levelIds } = scope
    if (levelIds === null) return true
    return (
      groups.length > 0 &&
      groups.every(({ levelId }) => levelId !== null && levelIds.includes(levelId))
    )
  })
}

/**
 * Keeps the rights that count for the log: a loan is only named when nothing else
 * allows the change.
 */
export function usedGrants(grants: Grant[]) {
  const own = grants.filter((grant) => !isLent(grant))
  return own.length > 0 ? own : grants
}

/**
 * Only the management corrects what has begun, and not with a loan.
 */
export const canCorrectPast = (grants: Grant[]) =>
  grants.some((grant) => grant.role === 'management' && !isLent(grant))

/**
 * Tells which teachers a person can follow. A role limited to some levels
 * follows those who teach at least one class of these levels.
 */
export async function teachersWithin(
  rights: Rights,
  teacherIds: string[],
  client: QueryClientContract
) {
  if (grantsOver(rights, []).length > 0) return new Set(teacherIds)
  const teachings = await Teaching.query({ client })
    .whereIn('teacherId', teacherIds)
    .preload('course', (course) => course.preload('groups'))
  return new Set(
    teachings
      .filter(({ course }) => course.groups.some((group) => grantsOver(rights, [group]).length > 0))
      .map(({ teacherId }) => teacherId)
  )
}
