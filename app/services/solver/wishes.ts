import type { SolverDaySlots, SolverPersonLimits, SolverWishRule } from '#contracts/solver'
import type { Slot } from '#services/day_grid'
import type { Entry, Profile } from '#services/solver/draft_problem'
import HourTable from '#services/solver/hour_table'
import { applying } from '#services/solver/soft_limits'
import type { BoardData, Limit, WeekBits, Wished } from '#services/week_board/types'

/**
 * How the parts of a school are called in a request
 */
interface Words {
  lesson: (id: string) => string
  room: (id: string) => string
  person: (audience: Limit['audience'], ids: string[]) => string
  day: (weekday: number) => string
  week: (week: WeekBits) => string
}

interface School {
  data: BoardData
  entries: Entry[]

  /**
   * Those who really are pupils
   */
  profiles: Profile[]
  teacherIds: string[]
  weeks: WeekBits[]
  halfDayCount: number

  /**
   * Rooms that leave with the request, with their real number of seats when a school has
   * set it aside
   */
  rooms: { id: string; seats?: number | null }[]
}

export interface DraftWish {
  isStrong: boolean
  rule: SolverWishRule
}

type Limits = { -readonly [Name in keyof SolverPersonLimits]: number }

const NAMES = {
  day_minutes: 'minutesPerDay',
  half_day_minutes: 'minutesPerHalfDay',
  day_span: 'spanMinutes',
} as const

const isWished = ({ isRequired }: Wished) => !isRequired

/**
 * A rule that the school has set aside for this calculation weighs far more than a wish.
 */
const isStrong = ({ isRelaxed = false }: Wished) => isRelaxed

/**
 * Says for the solver what a timetable can break. Each rule is read as the building grid
 * checks it.
 */
export default class DraftWishes {
  constructor(
    private school: School,
    private words: Words
  ) {}

  list(): DraftWish[] {
    return [
      ...this.listHours(),
      ...this.listPersons(
        'teacher',
        this.school.teacherIds.map((id) => [id])
      ),
      ...this.listPersons(
        'class',
        this.school.profiles.map(({ groupIds }) => groupIds)
      ),
      ...this.listSubjects(),
      ...this.listLunch(),
      ...this.listRecess(),
      ...this.listSeats(),
    ]
  }

  private get rules() {
    return this.school.data.rules
  }

  /**
   * Hours that a teacher prefers to avoid every week have a preference of their own.
   */
  private listHours(): DraftWish[] {
    const { teacherIds, rooms } = this.school
    const teachers = new Set(teacherIds)
    const known = new Set(rooms.map(({ id }) => id))
    return this.rules.unavailabilities.filter(isWished).flatMap((hours): DraftWish[] => {
      const { targetId, weeks } = hours
      const isUsual = teachers.has(targetId) && this.isEveryWeek(weeks) && !hours.isRelaxed
      if (isUsual) return []
      const slots = this.slotsOf(weeks, (table) => table.add('all', hours))
      if (slots.length === 0) return []
      if (known.has(targetId))
        return [
          {
            isStrong: isStrong(hours),
            rule: { kind: 'room_hours', roomId: this.words.room(targetId), slots },
          },
        ]
      const sessionIds = this.lessonsOf([targetId])
      if (sessionIds.length === 0) return []
      return [{ isStrong: isStrong(hours), rule: { kind: 'hours', sessionIds, slots } }]
    })
  }

  private listPersons(audience: Limit['audience'], people: string[][]): DraftWish[] {
    const mine = this.rules.limits.filter((limit) => limit.audience === audience)
    const kinds = [...new Set(mine.map(({ kind }) => kind))]
    return people.flatMap((ids) => {
      const applied = kinds
        .flatMap((kind) =>
          applying(
            mine.filter((limit) => limit.kind === kind),
            ({ targetId }) => targetId,
            ids
          )
        )
        .filter((limit) => isWished(limit) && limit.value !== null)
      return [true, false].flatMap((strong) => {
        const own = applied.filter((limit) => isStrong(limit) === strong)
        return [...this.describeLimits(audience, ids, own), ...this.describeEdges(ids, own)].map(
          (rule) => ({ isStrong: strong, rule })
        )
      })
    })
  }

  private describeLimits(
    audience: Limit['audience'],
    ids: string[],
    own: Limit[]
  ): SolverWishRule[] {
    const limits: Limits = {}
    const lower = (name: keyof Limits, value: number) => {
      limits[name] = Math.min(limits[name] ?? Infinity, value)
    }
    for (const { kind, value } of own) {
      if (kind in NAMES) lower(NAMES[kind as keyof typeof NAMES], value!)
      if (kind === 'worked_half_days') lower('workedHalfDays', value!)
      if (kind === 'free_half_days')
        lower('workedHalfDays', Math.max(0, this.school.halfDayCount - value!))
    }
    if (Object.keys(limits).length === 0) return []
    return [{ kind: 'limits', personId: this.words.person(audience, ids), limits }]
  }

  /**
   * Slots before the earliest hour, and after the latest one.
   */
  private describeEdges(ids: string[], own: Limit[]): SolverWishRule[] {
    const sessionIds = this.lessonsOf(ids, false)
    if (sessionIds.length === 0) return []
    return own.flatMap(({ kind, value }): SolverWishRule[] => {
      if (kind !== 'first_start' && kind !== 'last_end') return []
      const slots = this.slotsOf(3, (table) =>
        table.addWhere('all', ({ startMinute, endMinute }) =>
          kind === 'first_start' ? startMinute < value! : endMinute > value!
        )
      )
      return slots.length > 0 ? [{ kind: 'hours', sessionIds, slots }] : []
    })
  }

  private listSubjects(): DraftWish[] {
    const { entries, profiles } = this.school
    const found = new Map<string, DraftWish>()
    const { subjectLimits } = this.rules
    for (const subjectId of new Set(subjectLimits.map((limit) => limit.subjectId))) {
      const alike = subjectLimits.filter((limit) => limit.subjectId === subjectId)
      const ofSubject = entries.filter(({ lesson }) => lesson.subjectId === subjectId)
      for (const { groupIds } of profiles) {
        const sessionIds = ofSubject
          .filter((entry) => entry.groupIds.some((id) => groupIds.includes(id)))
          .map(({ lesson }) => this.words.lesson(lesson.id))
          .toSorted()
        if (sessionIds.length === 0) continue
        for (const limit of applying(alike, ({ groupId }) => groupId, groupIds).filter(isWished)) {
          const { dayLessons, dayMinutes } = limit
          const wish: DraftWish = {
            isStrong: isStrong(limit),
            rule: {
              kind: 'day_limit',
              sessionIds,
              ...(dayLessons !== null && { sessions: dayLessons }),
              ...(dayMinutes !== null && { minutes: dayMinutes }),
            },
          }
          found.set(JSON.stringify(wish), wish)
        }
      }
    }
    return [...found.values()]
  }

  private listLunch(): DraftWish[] {
    const { lunch } = this.rules
    if (!lunch || lunch.isRequired) return []
    const { startMinute, endMinute, freeMinutes } = lunch
    const described = { fromMinute: startMinute, toMinute: endMinute, freeMinutes }
    return [{ isStrong: isStrong(lunch), rule: { kind: 'lunch', lunch: described } }]
  }

  private listRecess(): DraftWish[] {
    if (!this.rules.hasRelaxedRecess) return []
    const slots = this.slotsOf(3, (table) =>
      table.addWhere('all', ({ hasRecessAfter = false }) => hasRecessAfter)
    )
    const sessionIds = this.school.entries
      .filter(({ lesson }) => lesson.slotCount > 1 && !lesson.canCrossRecess)
      .map(({ lesson }) => this.words.lesson(lesson.id))
    if (slots.length === 0 || sessionIds.length === 0) return []
    return [{ isStrong: true, rule: { kind: 'uncut', sessionIds, slots } }]
  }

  private listSeats(): DraftWish[] {
    return this.school.rooms.flatMap(({ id, seats }): DraftWish[] =>
      seats
        ? [
            {
              isStrong: true,
              rule: { kind: 'seats', roomId: this.words.room(id), capacity: seats },
            },
          ]
        : []
    )
  }

  /**
   * The lessons of a teacher, or of all the pupils who are in one of these groups.
   */
  private lessonsOf(ids: string[], isWide = true) {
    const together = isWide
      ? this.school.profiles
          .filter(({ groupIds }) => ids.some((id) => groupIds.includes(id)))
          .flatMap(({ groupIds }) => groupIds)
      : []
    const wanted = new Set([...ids, ...together])
    return this.school.entries
      .filter(({ teacherIds, groupIds }) =>
        [...teacherIds, ...groupIds].some((id) => wanted.has(id))
      )
      .map(({ lesson }) => this.words.lesson(lesson.id))
      .toSorted()
  }

  private isEveryWeek(weeks: WeekBits) {
    return weeks === 3 || this.school.weeks.length === 1
  }

  private slotsOf(weeks: WeekBits, fill: (table: HourTable) => void): SolverDaySlots[] {
    const { slots } = this.school.data
    const name = this.isEveryWeek(weeks) ? undefined : this.words.week(weeks)
    const sorted: Slot[] = slots.toSorted((a, b) => a.startMinute - b.startMinute)
    const table = new HourTable(sorted, this.words.day, name)
    fill(table)
    return table.of('all')
  }
}
