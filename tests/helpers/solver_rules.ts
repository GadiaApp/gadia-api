import type {
  SolverDaySlots,
  SolverPersonLimits,
  SolverPlacement,
  SolverProblem,
} from '#contracts/solver'

interface Taken {
  sessionId: string
  dayId: string
  weekId: string
  slots: number[]
  start: number
  end: number
  siteId: string | null
}

const isIn = (closed: SolverDaySlots[], { dayId, weekId, slots }: Taken) =>
  closed.some(
    (day) =>
      day.dayId === dayId &&
      (!day.weekIds || day.weekIds.includes(weekId)) &&
      day.slots.some((slot) => slots.includes(slot))
  )

/**
 * Says which promises of the exchange a timetable breaks, slot by slot. It is
 * written for the tests alone, from the description of the messages.
 */
export function brokenRules(problem: SolverProblem, placements: SolverPlacement[]): string[] {
  const broken = new Set<string>()
  const expect = (rule: string, isKept: boolean) => isKept || broken.add(rule)
  const sessions = new Map(problem.sessions.map((session) => [session.id, session]))
  const rooms = new Map(problem.rooms.map((room) => [room.id, room]))
  const placeOf = new Map(placements.map((placement) => [placement.sessionId, placement]))
  const sameWeeks = (a: SolverPlacement, b: SolverPlacement) =>
    a.weekIds.toSorted().join() === b.weekIds.toSorted().join()

  const taken = placements.flatMap((placement): Taken[] => {
    const session = sessions.get(placement.sessionId)!
    const day = problem.days.find(({ id }) => id === placement.dayId)!
    const { firstSlot, weekIds, roomId } = placement
    const slots = Array.from({ length: session.slotCount }, (_, index) => firstSlot + index)
    expect('grid', day.slots[slots.at(-1)!] !== undefined)
    expect('break', !slots.slice(0, -1).some((slot) => day.slots[slot].breakAfter))
    const crossed = slots.slice(0, -1).some((slot) => day.slots[slot].recessAfter)
    expect('recess', !crossed || session.mayCrossRecess === true)
    const { frequency } = session
    const isRightWeek =
      frequency.kind === 'everyWeek'
        ? weekIds.length === problem.cycle.length
        : weekIds.length === 1 && frequency.weekIds.includes(weekIds[0])
    expect('week', isRightWeek)
    const room = roomId ? rooms.get(roomId) : undefined
    expect('room', Boolean(room) === Boolean(session.roomTypeId))
    if (room) {
      expect('room_type', room.typeIds.includes(session.roomTypeId!))
      const present = problem.profiles.filter((profile) =>
        profile.groupIds.some((id) => session.groupIds.includes(id))
      )
      expect('capacity', present.reduce((sum, { size }) => sum + size, 0) <= room.capacity)
    }
    return weekIds.map((weekId) => ({
      sessionId: session.id,
      dayId: day.id,
      weekId,
      slots,
      start: day.slots[firstSlot].startMinute,
      end: day.slots[slots.at(-1)!].endMinute,
      siteId: room?.siteId ?? null,
    }))
  })

  const dayOf = ({ weekId, dayId }: Taken) => `${weekId} ${dayId}`
  const halfIn = ({ dayId, slots }: Taken) => {
    const day = problem.days.find(({ id }) => id === dayId)!
    return day.slots.slice(0, slots[0] + 1).filter(({ opensHalfDay }) => opensHalfDay).length
  }
  const halfOf = (one: Taken) => `${dayOf(one)} ${halfIn(one)}`
  const minutesOf = (list: Taken[]) =>
    list.reduce((sum, { sessionId }) => sum + (sessions.get(sessionId)!.countedMinutes ?? 0), 0)
  const positionOf = ({ dayId }: Taken) => problem.days.find(({ id }) => id === dayId)!.position!

  for (const { kind, sessionIds } of problem.relations ?? [])
    for (const first of taken.filter(({ sessionId }) => sessionId === sessionIds[0]))
      for (const second of taken.filter(({ sessionId }) => sessionId === sessionIds[1])) {
        if (first.weekId !== second.weekId) continue
        const days = Math.abs(positionOf(first) - positionOf(second))
        const isSameHalf = halfOf(first) === halfOf(second)
        const isKept = {
          different_half_days: !isSameHalf,
          different_days: days > 0,
          two_days_apart: days > 1,
          same_day: days === 0,
          ordered:
            positionOf(first) < positionOf(second) || (days === 0 && first.start < second.start),
          not_consecutive: !isSameHalf || second.slots[0] !== first.slots.at(-1)! + 1,
          same_start: days === 0 && first.start === second.start,
          consecutive: isSameHalf && second.slots[0] === first.slots.at(-1)! + 1,
        }[kind]
        expect(kind, isKept)
      }
  for (const { sessionIds, sessions: most, minutes } of problem.dayLimits ?? []) {
    const own = taken.filter(({ sessionId }) => sessionIds.includes(sessionId))
    for (const day of Map.groupBy(own, dayOf).values()) {
      expect('day sessions', day.length <= (most ?? Infinity))
      expect('day limit minutes', minutesOf(day) <= (minutes ?? Infinity))
    }
  }

  const { limits } = problem
  const checkOwner = (
    owns: (sessionId: string) => boolean,
    closed: SolverDaySlots[],
    daily: { slots?: number; span?: number; isPerson: boolean; limits?: SolverPersonLimits }
  ) => {
    const own = taken.filter(({ sessionId }) => owns(sessionId))
    const { minutesPerDay, minutesPerHalfDay, spanMinutes, workedHalfDays } = daily.limits ?? {}
    const heaviest = (keyOf: (one: Taken) => string) =>
      Math.max(0, ...[...Map.groupBy(own, keyOf).values()].map(minutesOf))
    expect('minutes', heaviest(dayOf) <= (minutesPerDay ?? Infinity))
    expect('half minutes', heaviest(halfOf) <= (minutesPerHalfDay ?? Infinity))
    for (const week of Map.groupBy(own, ({ weekId }) => weekId).values())
      expect('halves', new Set(week.map(halfOf)).size <= (workedHalfDays ?? Infinity))
    expect('unavailable', !own.some((one) => isIn(closed, one)))
    const days = Map.groupBy(own, ({ dayId, weekId }) => `${dayId} ${weekId}`)
    for (const day of days.values()) {
      const slots = day.flatMap((one) => one.slots)
      expect('conflict', new Set(slots).size === slots.length)
      if (!daily.isPerson) continue
      const start = Math.min(...day.map((one) => one.start))
      const end = Math.max(...day.map((one) => one.end))
      expect('load', slots.length <= (daily.slots ?? Infinity))
      expect('span', end - start <= Math.min(daily.span ?? Infinity, spanMinutes ?? Infinity))
      if (limits.lunch) {
        const { fromMinute, toMinute, freeMinutes } = limits.lunch
        let free = 0
        let longest = 0
        for (let minute = fromMinute; minute < toMinute; minute++) {
          free = day.some((one) => one.start <= minute && minute < one.end) ? 0 : free + 1
          longest = Math.max(longest, free)
        }
        expect('lunch', longest >= freeMinutes)
      }
      for (const former of day)
        for (const next of day) {
          if (next.start < former.end || !former.siteId || !next.siteId) continue
          const pair = [former.siteId, next.siteId]
          const travel = problem.travelTimes.find(({ siteIds }) =>
            pair.every((id) => siteIds.includes(id))
          )
          const isSame = former.siteId === next.siteId
          expect('travel', isSame || next.start - former.end >= travel!.minutes)
        }
    }
  }

  for (const { id, unavailable, limits: own } of problem.teachers)
    checkOwner((sessionId) => sessions.get(sessionId)!.teacherIds.includes(id), unavailable, {
      slots: limits.teacherSlotsPerDay,
      span: limits.teacherSpanMinutes,
      limits: own,
      isPerson: true,
    })
  for (const { groupIds, limits: own } of problem.profiles)
    checkOwner(
      (sessionId) => sessions.get(sessionId)!.groupIds.some((id) => groupIds.includes(id)),
      [],
      {
        slots: limits.profileSlotsPerDay,
        span: limits.profileSpanMinutes,
        limits: own,
        isPerson: true,
      }
    )
  for (const { id, unavailable } of problem.groups)
    checkOwner((sessionId) => sessions.get(sessionId)!.groupIds.includes(id), unavailable, {
      isPerson: false,
    })
  for (const { id, unavailable } of problem.rooms)
    checkOwner((sessionId) => placeOf.get(sessionId)!.roomId === id, unavailable, {
      isPerson: false,
    })

  const { courseSessionsPerDay } = limits
  if (courseSessionsPerDay !== undefined) {
    const days = Map.groupBy(
      taken,
      ({ sessionId, dayId, weekId }) => `${sessions.get(sessionId)!.courseId} ${dayId} ${weekId}`
    )
    for (const day of days.values()) expect('course', day.length <= courseSessionsPerDay)
  }

  for (const { sessionIds } of problem.alignments) {
    const [first, ...others] = sessionIds.map((id) => placeOf.get(id)!)
    for (const other of others)
      expect(
        'alignment',
        first.dayId === other.dayId &&
          first.firstSlot === other.firstSlot &&
          sameWeeks(first, other)
      )
  }
  for (const { sessionIds } of problem.sequences) {
    for (const [index, id] of sessionIds.slice(1).entries()) {
      const former = placeOf.get(sessionIds[index])!
      const next = placeOf.get(id)!
      const end = former.firstSlot + sessions.get(former.sessionId)!.slotCount
      expect(
        'sequence',
        former.dayId === next.dayId && end === next.firstSlot && sameWeeks(former, next)
      )
    }
  }
  for (const lock of problem.locks) {
    const place = placeOf.get(lock.sessionId)!
    const isKept =
      place.dayId === lock.dayId &&
      place.firstSlot === lock.firstSlot &&
      sameWeeks(place, lock) &&
      (!lock.roomId || lock.roomId === place.roomId)
    expect('lock', isKept)
  }
  return [...broken]
}
