import type { LimitKind } from '#models/load_limit'
import type HalfDays from '#services/week_board/half_days'
import type {
  Actor,
  BoardLesson,
  Issue,
  IssueCode,
  IssueLevel,
  Limit,
  Placement,
  Rules,
  SubjectDayLimit,
} from '#services/week_board/types'

/**
 * A lesson with the place where it is, or where it would be
 */
export interface Placed {
  lesson: BoardLesson
  place: Placement
}

interface Settings {
  rules: Rules
  halfDays: HalfDays
  siteOf: Map<string, string>
}

const BUSY: Record<Actor['kind'], IssueCode> = {
  teacher: 'teacher_busy',
  pupils: 'pupils_busy',
  room: 'room_busy',
}

const levelOf = ({ isRequired }: { isRequired: boolean }): IssueLevel =>
  isRequired ? 'required' : 'wished'

const idsOf = (group: Placed[]) => group.map(({ lesson }) => lesson.id)

const byStart = (a: Placed, b: Placed) =>
  a.place.weekday - b.place.weekday || a.place.startMinute - b.place.startMinute

function groupInto<Key>(group: Placed[], keyOf: (placed: Placed) => Key) {
  const parts = new Map<Key, Placed[]>()
  for (const placed of group) {
    const key = keyOf(placed)
    parts.set(key, [...(parts.get(key) ?? []), placed])
  }
  return parts
}

const minutesOf = (group: Placed[]) =>
  group.reduce((sum, { lesson }) => sum + lesson.countedMinutes, 0)

export const crosses = (
  a: { startMinute: number; endMinute: number },
  b: { startMinute: number; endMinute: number }
) => a.startMinute < b.endMinute && b.startMinute < a.endMinute

/**
 * Keeps the rules that apply to an actor: an exception hides the value of the
 * school, even when it has none itself.
 */
function pick<Rule>(rules: Rule[], targetOf: (rule: Rule) => string | null, ids: string[]) {
  const own = rules.filter((rule) => ids.includes(targetOf(rule) ?? ''))
  return own.length > 0 ? own : rules.filter((rule) => targetOf(rule) === null)
}

/**
 * Checks one actor against the rules, during one week.
 */
export default class ActorRules {
  private found: Issue[] = []
  private readonly target: string | null
  private readonly limits: Limit[]

  constructor(
    private actor: Actor,
    private settings: Settings
  ) {
    this.target = actor.kind === 'pupils' ? null : actor.ids[0]
    this.limits = this.pickLimits()
  }

  /**
   * "week" holds the lessons of the actor during this week.
   */
  check(week: Placed[]): Issue[] {
    this.found = []
    const sorted = week.toSorted(byStart)
    this.checkBusy(sorted)
    this.checkUnavailable(sorted)
    if (this.actor.kind === 'room') return this.found

    const days = groupInto(sorted, ({ place }) => place.weekday)
    for (const day of days.values()) {
      this.checkDay(day)
      this.checkLunch(day)
      this.checkTravels(day)
    }
    this.checkHalfDays(sorted)
    if (this.actor.kind === 'pupils') this.checkSubjects(sorted, days)
    return this.found
  }

  private add(code: IssueCode, level: IssueLevel, group: Placed[], targetId = this.target) {
    this.found.push({ code, level, targetId, lessonIds: idsOf(group).toSorted() })
  }

  private pickLimits() {
    const { kind, ids } = this.actor
    if (kind === 'room') return []
    const audience = kind === 'teacher' ? 'teacher' : 'class'
    const mine = this.settings.rules.limits.filter((limit) => limit.audience === audience)
    const kinds = new Set(mine.map((limit) => limit.kind))
    return [...kinds].flatMap((limitKind) =>
      pick(
        mine.filter((limit) => limit.kind === limitKind),
        ({ targetId }) => targetId,
        ids
      ).filter(({ value }) => value !== null)
    )
  }

  private forEachLimit(kind: LimitKind, act: (value: number, limit: Limit) => void) {
    for (const limit of this.limits) if (limit.kind === kind) act(limit.value!, limit)
  }

  private checkBusy(sorted: Placed[]) {
    for (const [index, first] of sorted.entries()) {
      for (const second of sorted.slice(index + 1)) {
        if (second.place.weekday !== first.place.weekday) break
        if (second.place.startMinute >= first.place.endMinute) break
        this.add(BUSY[this.actor.kind], 'conflict', [first, second])
      }
    }
  }

  private checkUnavailable(sorted: Placed[]) {
    const mine = this.settings.rules.unavailabilities.filter(({ targetId }) =>
      this.actor.ids.includes(targetId)
    )
    for (const hours of mine) {
      const hit = sorted.filter(
        ({ place }) =>
          place.weekday === hours.weekday &&
          (place.weeks & hours.weeks) !== 0 &&
          crosses(place, hours)
      )
      for (const placed of hit) this.add('unavailable', levelOf(hours), [placed], hours.targetId)
    }
  }

  private checkDay(day: Placed[]) {
    const last = day.reduce((a, b) => (b.place.endMinute > a.place.endMinute ? b : a))
    const [first] = day
    this.forEachLimit('day_minutes', (value, limit) => {
      if (minutesOf(day) > value) this.add('day_minutes', levelOf(limit), day)
    })
    this.forEachLimit('half_day_minutes', (value, limit) => {
      for (const half of this.halvesOf(day).values())
        if (minutesOf(half) > value) this.add('half_day_minutes', levelOf(limit), half)
    })
    this.forEachLimit('day_span', (value, limit) => {
      const isTooLong = last.place.endMinute - first.place.startMinute > value
      if (isTooLong) this.add('day_span', levelOf(limit), [...new Set([first, last])])
    })
    this.forEachLimit('first_start', (value, limit) => {
      const early = day.filter(({ place }) => place.startMinute < value)
      for (const placed of early) this.add('first_start', levelOf(limit), [placed])
    })
    this.forEachLimit('last_end', (value, limit) => {
      const late = day.filter(({ place }) => place.endMinute > value)
      for (const placed of late) this.add('last_end', levelOf(limit), [placed])
    })
  }

  private halvesOf(group: Placed[]) {
    return groupInto(group, ({ place }) =>
      this.settings.halfDays.of(place.weekday, place.startMinute)
    )
  }

  /**
   * Names first the lessons that are alone in their half-day: moving one of them
   * is enough to free it.
   */
  private checkHalfDays(sorted: Placed[]) {
    const halves = [...this.halvesOf(sorted).values()]
    const alone = halves.filter((half) => half.length === 1).flat()
    const named = alone.length > 0 ? alone : sorted
    this.forEachLimit('worked_half_days', (value, limit) => {
      if (halves.length > value) this.add('worked_half_days', levelOf(limit), named)
    })
    this.forEachLimit('free_half_days', (value, limit) => {
      const free = this.settings.halfDays.count - halves.length
      if (free < value && named.length > 0) this.add('free_half_days', levelOf(limit), named)
    })
  }

  private checkLunch(day: Placed[]) {
    const { lunch } = this.settings.rules
    if (!lunch) return
    const during = day.filter(({ place }) => crosses(place, lunch))
    let free = 0
    let from = lunch.startMinute
    for (const { place } of during) {
      free = Math.max(free, place.startMinute - from)
      from = Math.max(from, place.endMinute)
    }
    free = Math.max(free, lunch.endMinute - from)
    if (free < lunch.freeMinutes) this.add('lunch', levelOf(lunch), during)
  }

  /**
   * Looks at each lesson and those that can come right after it: there are
   * several when lessons are in conflict.
   */
  private checkTravels(day: Placed[]) {
    if (this.settings.rules.travels.length === 0) return
    for (const former of day) {
      const later = day.filter(({ place }) => place.startMinute >= former.place.endMinute)
      const firstEnd = Math.min(...later.map(({ place }) => place.endMinute))
      const following = later.filter(({ place }) => place.startMinute < firstEnd)
      for (const next of following)
        if (this.isTooFar(former, next)) this.add('travel', 'required', [former, next])
    }
  }

  private isTooFar(former: Placed, next: Placed) {
    const { siteOf, rules } = this.settings
    const pause = next.place.startMinute - former.place.endMinute
    const from = former.lesson.roomIds.map((id) => siteOf.get(id))
    const to = next.lesson.roomIds.map((id) => siteOf.get(id))
    return rules.travels.some(({ siteId, otherSiteId, minutes }) => {
      const goes = from.includes(siteId) && to.includes(otherSiteId)
      const comesBack = from.includes(otherSiteId) && to.includes(siteId)
      return (goes || comesBack) && minutes > pause
    })
  }

  private checkSubjects(sorted: Placed[], days: Map<number, Placed[]>) {
    const { subjectLimits, gaps } = this.settings.rules
    for (const subjectId of new Set(subjectLimits.map((limit) => limit.subjectId))) {
      const rules = subjectLimits.filter((limit) => limit.subjectId === subjectId)
      for (const limit of pick(rules, ({ groupId }) => groupId, this.actor.ids))
        for (const day of days.values()) this.checkSubjectDay(limit, day)
    }
    for (const { subjectId, otherSubjectId, kind, isRequired } of gaps) {
      const of = (id: string) => sorted.filter(({ lesson }) => lesson.subjectId === id)
      for (const first of of(subjectId)) {
        for (const second of of(otherSubjectId)) {
          const isSame = first.lesson.id === second.lesson.id
          if (!isSame && this.breaksGap(kind, first, second))
            this.add(`gap_${kind}`, levelOf({ isRequired }), [first, second])
        }
      }
    }
  }

  private checkSubjectDay(limit: SubjectDayLimit, day: Placed[]) {
    const lessons = day.filter(({ lesson }) => lesson.subjectId === limit.subjectId)
    const isTooMany = limit.dayLessons !== null && lessons.length > limit.dayLessons
    const isTooLong = limit.dayMinutes !== null && minutesOf(lessons) > limit.dayMinutes
    if (isTooMany || isTooLong) this.add('subject_day', levelOf(limit), lessons)
  }

  private breaksGap(kind: Rules['gaps'][number]['kind'], first: Placed, second: Placed) {
    const { halfDays } = this.settings
    const half = ({ place }: Placed) => halfDays.of(place.weekday, place.startMinute)
    const days = Math.abs(first.place.weekday - second.place.weekday)
    switch (kind) {
      case 'half_day':
        return half(first) === half(second)
      case 'day':
        return days < 1
      case 'two_days':
        return days < 2
      case 'before':
        return byStart(first, second) >= 0
      case 'no_follow':
        return halfDays.follows(first.place, second.place)
    }
  }
}
