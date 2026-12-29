import type { SolverDaySlots, SolverPlacement, SolverProblem } from '#contracts/solver'
import { brokenRules } from '#tests/helpers/solver_rules'

/**
 * Tells whether a timetable misses a wish, written for the tests alone. A wish that
 * says the same thing as a rule is tried as this rule.
 */
export function missesWishes(problem: SolverProblem, placements: SolverPlacement[]) {
  const sessions = new Map(problem.sessions.map((session) => [session.id, session]))
  const placeOf = new Map(placements.map((place) => [place.sessionId, place]))
  const isOn = (list: SolverDaySlots[], sessionId: string, isShort = false) => {
    const { dayId, firstSlot, weekIds } = placeOf.get(sessionId)!
    const { slotCount } = sessions.get(sessionId)!
    const end = firstSlot + slotCount - (isShort ? 1 : 0)
    return list.some(
      (day) =>
        day.dayId === dayId &&
        (day.weekIds ?? weekIds).some((id) => weekIds.includes(id)) &&
        day.slots.some((slot) => firstSlot <= slot && slot < end)
    )
  }
  const breaks = (rules: Partial<SolverProblem>) => {
    const free: SolverProblem = {
      ...problem,
      travelTimes: problem.travelTimes.map((travel) => ({ ...travel, minutes: 0 })),
      rooms: problem.rooms.map((room) => ({ ...room, unavailable: [], capacity: 1e6 })),
      teachers: problem.teachers.map(({ id }) => ({ id, unavailable: [], avoid: [] })),
      groups: problem.groups.map(({ id }) => ({ id, unavailable: [] })),
      profiles: problem.profiles.map(({ id, size, groupIds }) => ({ id, size, groupIds })),
      alignments: [],
      sequences: [],
      locks: [],
      limits: {},
      relations: [],
      dayLimits: [],
      ...rules,
    }
    return brokenRules(free, placements).length > 0
  }
  const id = 'wish'
  const wishes = (problem.wishes ?? []).some(({ rule }) => {
    switch (rule.kind) {
      case 'hours':
        return rule.sessionIds.some((sessionId) => isOn(rule.slots, sessionId))
      case 'uncut':
        return rule.sessionIds.some((sessionId) => isOn(rule.slots, sessionId, true))
      case 'room_hours':
        return placements.some(
          ({ roomId, sessionId }) => roomId === rule.roomId && isOn(rule.slots, sessionId)
        )
      case 'seats':
        return placements.some(({ roomId, sessionId }) => {
          const { groupIds } = sessions.get(sessionId)!
          const pupils = problem.profiles.filter((one) =>
            one.groupIds.some((groupId) => groupIds.includes(groupId))
          )
          const size = pupils.reduce((sum, one) => sum + one.size, 0)
          return roomId === rule.roomId && size > rule.capacity
        })
      case 'limits': {
        const limit = <Person extends { id: string }>(list: Person[]) =>
          list.map((one) => (one.id === rule.personId ? { ...one, limits: rule.limits } : one))
        return breaks({
          teachers: limit(problem.teachers.map((one) => ({ ...one, unavailable: [], avoid: [] }))),
          profiles: limit(problem.profiles),
        })
      }
      case 'lunch':
        return breaks({ limits: { lunch: rule.lunch } })
      case 'relation':
        return breaks({ relations: [{ id, kind: rule.relation, sessionIds: rule.sessionIds }] })
      case 'day_limit':
        return breaks({ dayLimits: [{ ...rule, id }] })
    }
  })
  const isAvoided = problem.teachers.some(({ id: teacherId, avoid }) =>
    problem.sessions.some(
      (session) => session.teacherIds.includes(teacherId) && isOn(avoid, session.id)
    )
  )
  return wishes || isAvoided
}
