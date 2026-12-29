import type { SolverPersonLimits, SolverRelationKind } from '#contracts/solver'
import type { LimitKind } from '#models/load_limit'
import type { Entry, Profile } from '#services/solver/draft_problem'
import { applying, requiredLimit } from '#services/solver/soft_limits'
import type HalfDays from '#services/week_board/half_days'
import type {
  BoardLesson,
  Gap,
  Limit,
  Link,
  Rules,
  WeekBits,
  Wished,
} from '#services/week_board/types'

export interface LessonPair {
  kind: SolverRelationKind
  lessonIds: [string, string]
}

export interface LessonDayLimit {
  lessonIds: string[]
  sessions: number | null
  minutes: number | null
}

const WEEKS: WeekBits[] = [1, 2]

const GAPS: Record<Gap['kind'], SolverRelationKind> = {
  half_day: 'different_half_days',
  day: 'different_days',
  two_days: 'two_days_apart',
  before: 'ordered',
  no_follow: 'not_consecutive',
}

const LINKS: Partial<Record<Link['kind'], SolverRelationKind>> = {
  same_day: 'same_day',
  different_days: 'different_days',
  ordered: 'ordered',
  no_follow: 'not_consecutive',
}

/**
 * Required, these lessons move as a block instead
 */
const WISHED_LINKS: Partial<Record<Link['kind'], SolverRelationKind>> = {
  together: 'same_start',
  follow: 'consecutive',
}

const isRequired = (rule: Wished) => rule.isRequired

/**
 * The first lesson comes first for these ones only
 */
const DIRECTED = new Set<SolverRelationKind>(['ordered', 'not_consecutive', 'consecutive'])

const isFixed = ({ isLocked, placement }: BoardLesson) => isLocked && placement !== null

const largest = (sums: Map<unknown, number>) => Math.max(0, ...sums.values())

const shares = (one: Entry, other: Entry, { groupIds }: Profile) =>
  one.groupIds.some((id) => groupIds.includes(id)) &&
  other.groupIds.some((id) => groupIds.includes(id))

/**
 * Says for the solver the rules of each person and those between lessons, exactly as
 * the building grid checks them. What locked lessons already break is let through:
 * somebody wanted their places.
 */
export default class PersonalRules {
  constructor(
    private entries: Entry[],
    private profiles: Profile[],
    private rules: Rules,
    private halfDays: HalfDays
  ) {}

  /**
   * "ids" are a teacher, or all the groups of some pupils.
   */
  limitsOf(audience: Limit['audience'], ids: string[]): SolverPersonLimits | null {
    const of = (kind: LimitKind) => requiredLimit(this.rules.limits, audience, kind, ids)
    const free = of('free_half_days')
    const worked = [of('worked_half_days'), free === null ? null : this.halfDays.count - free]
    const known = worked.filter((value) => value !== null)
    const locked = this.measureLocked(audience, ids)
    const limits = {
      minutesPerDay: [of('day_minutes'), locked.day],
      minutesPerHalfDay: [of('half_day_minutes'), locked.half],
      spanMinutes: [of('day_span'), locked.span],
      workedHalfDays: [known.length > 0 ? Math.min(...known) : null, locked.halves],
    } as const
    const kept = Object.entries(limits).flatMap(([name, [value, least]]) =>
      value === null ? [] : [[name, Math.max(value, least)]]
    )
    return kept.length > 0 ? Object.fromEntries(kept) : null
  }

  /**
   * Pairs of lessons that the same pupils have, or that somebody has linked.
   */
  listPairs(isWanted = isRequired): LessonPair[] {
    const pairs = new Map<string, LessonPair>()
    const add = (kind: SolverRelationKind, first: Entry, second: Entry) => {
      if (isFixed(first.lesson) && isFixed(second.lesson)) return
      const ids = [first.lesson.id, second.lesson.id] as [string, string]
      const lessonIds = DIRECTED.has(kind) ? ids : (ids.toSorted() as [string, string])
      pairs.set([kind, ...lessonIds].join(' '), { kind, lessonIds })
    }
    for (const { subjectId, otherSubjectId, kind } of this.rules.gaps.filter(isWanted)) {
      const of = (id: string) => this.entries.filter(({ lesson }) => lesson.subjectId === id)
      for (const first of of(subjectId))
        for (const second of of(otherSubjectId)) {
          const isOther = first.lesson.id !== second.lesson.id
          if (isOther && this.profiles.some((profile) => shares(first, second, profile)))
            add(GAPS[kind], first, second)
        }
    }
    return [...pairs.values()]
  }

  /**
   * The pairs of a link, or null when it is not one of these.
   */
  listLinkPairs({ kind, isRequired: isRule, lessonIds }: Link): LessonPair[] | null {
    const relation = LINKS[kind] ?? (isRule ? null : WISHED_LINKS[kind])
    if (!relation) return null
    const members = lessonIds.flatMap(
      (id) => this.entries.find(({ lesson }) => lesson.id === id) ?? []
    )
    const isChain = kind === 'ordered' || kind === 'no_follow' || kind === 'follow'
    return members.flatMap((first, index) =>
      members
        .slice(index + 1, isChain ? index + 2 : undefined)
        .filter((second) => !isFixed(first.lesson) || !isFixed(second.lesson))
        .map((second) => ({ kind: relation, lessonIds: [first.lesson.id, second.lesson.id] }))
    )
  }

  /**
   * The lessons of a subject that some pupils can have in a day.
   */
  listDayLimits(): LessonDayLimit[] {
    const limits = new Map<string, LessonDayLimit>()
    for (const subjectId of new Set(this.rules.subjectLimits.map((limit) => limit.subjectId))) {
      const alike = this.rules.subjectLimits.filter((limit) => limit.subjectId === subjectId)
      const ofSubject = this.entries.filter(({ lesson }) => lesson.subjectId === subjectId)
      for (const profile of this.profiles) {
        const entries = ofSubject.filter((entry) => shares(entry, entry, profile))
        if (entries.every(({ lesson }) => isFixed(lesson))) continue
        const lessonIds = entries.map(({ lesson }) => lesson.id).toSorted()
        const locked = this.measure(entries.filter(({ lesson }) => isFixed(lesson)))
        for (const limit of applying(alike, ({ groupId }) => groupId, profile.groupIds)) {
          const { dayLessons, dayMinutes } = limit
          if (!limit.isRequired) continue
          const sessions = dayLessons && Math.max(dayLessons, locked.count)
          const minutes = dayMinutes && Math.max(dayMinutes, locked.day)
          const values = { lessonIds, sessions, minutes }
          limits.set(JSON.stringify(values), values)
        }
      }
    }
    return [...limits.values()]
  }

  private measureLocked(audience: Limit['audience'], ids: string[]) {
    const isTheirs = ({ teacherIds, groupIds }: Entry) =>
      (audience === 'teacher' ? teacherIds : groupIds).some((id) => ids.includes(id))
    return this.measure(this.entries.filter((entry) => isFixed(entry.lesson) && isTheirs(entry)))
  }

  /**
   * The busiest day, half-day and week of some placed lessons.
   */
  private measure(entries: Entry[]) {
    const [counts, days, halves, starts, ends] = Array.from(
      { length: 5 },
      () => new Map<string, number>()
    )
    const worked = new Map<WeekBits, Set<number>>()
    const add = (sums: Map<string, number>, key: string, value: number) =>
      sums.set(key, (sums.get(key) ?? 0) + value)
    for (const { lesson } of entries) {
      const { weekday, startMinute, endMinute, weeks } = lesson.placement!
      const half = this.halfDays.of(weekday, startMinute)
      for (const week of WEEKS.filter((bit) => (weeks & bit) !== 0)) {
        const day = `${week} ${weekday}`
        add(counts, day, 1)
        add(days, day, lesson.countedMinutes)
        add(halves, `${week} ${half}`, lesson.countedMinutes)
        starts.set(day, Math.min(starts.get(day) ?? startMinute, startMinute))
        ends.set(day, Math.max(ends.get(day) ?? endMinute, endMinute))
        worked.set(week, (worked.get(week) ?? new Set()).add(half))
      }
    }
    const spans = [...ends].map(([day, end]) => end - starts.get(day)!)
    return {
      count: largest(counts),
      day: largest(days),
      half: largest(halves),
      span: Math.max(0, ...spans),
      halves: Math.max(0, ...[...worked.values()].map((own) => own.size)),
    }
  }
}
