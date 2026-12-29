import DayGrid from '#services/day_grid'
import ActorRules, { crosses, type Placed } from '#services/week_board/actor_rules'
import HalfDays from '#services/week_board/half_days'
import type {
  Actor,
  BoardData,
  BoardLesson,
  Issue,
  Link,
  Placement,
  WeekBits,
} from '#services/week_board/types'

/**
 * New places of some lessons. Null takes one off the grid.
 */
export type Moves = Map<string, Placement | null>

export type PlaceState = 'free' | 'discouraged' | 'impossible'

export interface PossiblePlace {
  place: Placement
  state: PlaceState
  issues: Issue[]
}

const WEEKS: WeekBits[] = [1, 2]

const compare = (a: string, b: string) => (a < b ? -1 : Number(a > b))

const keyOf = ({ code, level, targetId, lessonIds }: Issue) =>
  [code, level, targetId, ...lessonIds].join(' ')

/**
 * The same thing can go wrong in both weeks, or for several groups of pupils: it
 * is said once.
 */
function unique(issues: Issue[]) {
  const known = new Map(issues.map((issue) => [keyOf(issue), issue]))
  return [...known].toSorted(([a], [b]) => compare(a, b)).map(([, issue]) => issue)
}

export function stateOf(issues: Issue[]): PlaceState {
  if (issues.length === 0) return 'free'
  return issues.every(({ level }) => level === 'wished') ? 'discouraged' : 'impossible'
}

/**
 * The lessons of a timetable on the grid of a week, with everything that they
 * have to respect. It reads nothing and changes nothing: moves are only tried.
 */
export default class WeekBoard {
  readonly grid: DayGrid
  readonly lessons: Map<string, BoardLesson>
  private halfDays: HalfDays
  private siteOf: Map<string, string>
  private actorsOf = new Map<string, Actor[]>()
  private linksOf = new Map<string, Link[]>()
  private rulesOf = new Map<Actor, ActorRules>()

  constructor(private data: BoardData) {
    this.grid = new DayGrid(data.slots)
    this.halfDays = new HalfDays(this.grid.slots)
    this.lessons = new Map(data.lessons.map((lesson) => [lesson.id, lesson]))
    this.siteOf = new Map(data.rooms.map(({ id, siteId }) => [id, siteId]))
    this.index(data.actors, this.actorsOf)
    this.index(data.links, this.linksOf)
  }

  /**
   * Everything that is wrong in the timetable as it is.
   */
  check(): Issue[] {
    const gone = this.data.lessons.flatMap(({ id, goneTeacherIds }) =>
      goneTeacherIds.map((targetId): Issue => ({
        code: 'teacher_gone',
        level: 'required',
        targetId,
        lessonIds: [id],
      }))
    )
    return unique([...gone, ...this.issuesOf([...this.lessons.keys()])])
  }

  /**
   * What would be wrong for these lessons if the moves were made.
   */
  issuesOf(ids: string[], moves: Moves = new Map()): Issue[] {
    const wanted = new Set(ids)
    const actors = new Set(ids.flatMap((id) => this.actorsOf.get(id) ?? []))
    const links = new Set(ids.flatMap((id) => this.linksOf.get(id) ?? []))
    const found = [
      ...[...actors].flatMap((actor) => this.checkActor(actor, moves)),
      ...[...links].flatMap((link) => this.checkLink(link, moves)),
      ...ids.flatMap((id) => this.checkRooms(id, moves)),
      ...ids.flatMap((id) => this.checkRecess(id, moves)),
      ...ids.flatMap((id) => this.checkStart(id, moves)),
    ]
    return unique(found.filter(({ lessonIds }) => lessonIds.some((id) => wanted.has(id))))
  }

  /**
   * The lessons that move with this one, itself included.
   */
  blockOf(id: string): string[] {
    const block = new Set([id])
    for (const member of block) {
      const links = this.linksOf.get(member) ?? []
      for (const { kind, isRequired, lessonIds } of links)
        if (kind === 'together' && isRequired) for (const other of lessonIds) block.add(other)
    }
    return [...block]
  }

  /**
   * Tries every place of the grid for a lesson, with those that move with it.
   */
  placesOf(id: string): PossiblePlace[] {
    const lesson = this.lessons.get(id)!
    const weeks = lesson.canChooseWeek ? WEEKS : [lesson.weeks]
    return this.grid.slots.flatMap(({ weekday, startMinute }) =>
      weeks.flatMap((week) => {
        const moves = this.moveBlock(id, weekday, startMinute, week)
        if (!moves) return []
        const issues = this.issuesOf([...moves.keys()], moves)
        return [{ place: moves.get(id)!, state: stateOf(issues), issues }]
      })
    )
  }

  /**
   * Null when one of the lessons does not fit in the day.
   */
  moveBlock(id: string, weekday: number, startMinute: number, week?: WeekBits): Moves | null {
    const moves: Moves = new Map()
    for (const member of this.blockOf(id)) {
      const lesson = this.lessons.get(member)!
      const endMinute = this.grid.endOf(weekday, startMinute, lesson.slotCount)
      if (endMinute === null) return null
      const weeks = lesson.canChooseWeek ? (week === 3 ? 1 : (week ?? 1)) : lesson.weeks
      moves.set(member, { weekday, startMinute, endMinute, weeks })
    }
    return moves
  }

  /**
   * The lessons that could move to this place, without breaking anything that is
   * required.
   */
  fillersOf(weekday: number, startMinute: number, week?: WeekBits) {
    return this.data.lessons.flatMap(({ id, placement }) => {
      const isThere = placement?.weekday === weekday && placement.startMinute === startMinute
      const moves = isThere ? null : this.moveBlock(id, weekday, startMinute, week)
      if (!moves || [...moves.keys()].some((member) => this.lessons.get(member)!.isLocked))
        return []
      const issues = this.issuesOf([...moves.keys()], moves)
      const state = stateOf(issues)
      return state === 'impossible' ? [] : [{ lessonId: id, state, issues }]
    })
  }

  /**
   * The lessons that can take each other's place, with what would be wrong.
   */
  exchangesOf(id: string) {
    const lesson = this.lessons.get(id)!
    const { placement } = lesson
    if (!placement || lesson.isLocked || this.blockOf(id).length > 1) return []
    return this.data.lessons.flatMap((other) => {
      const there = other.placement
      if (!there || other.id === id || other.isLocked) return []
      if (other.slotCount !== lesson.slotCount || this.blockOf(other.id).length > 1) return []
      const isSamePlace =
        there.weekday === placement.weekday && there.startMinute === placement.startMinute
      if (isSamePlace) return []
      const moves: Moves = new Map([
        [id, { ...there, weeks: placement.weeks }],
        [other.id, { ...placement, weeks: there.weeks }],
      ])
      const issues = this.issuesOf([id, other.id], moves)
      return [{ lessonId: other.id, state: stateOf(issues), issues }]
    })
  }

  /**
   * The rooms that nobody uses during a place, of the type of the lesson.
   */
  freeRooms(id: string, place: Placement, moves: Moves = new Map()): string[] {
    const { roomTypeId } = this.lessons.get(id)!
    const busy = new Set(
      this.data.lessons
        .filter((other) => other.id !== id && this.meets(this.placeOf(other.id, moves), place))
        .flatMap(({ roomIds }) => roomIds)
    )
    const closed = this.data.rules.unavailabilities.filter(
      (hours) => hours.isRequired && this.meets(hours, place)
    )
    for (const { targetId } of closed) busy.add(targetId)
    return this.data.rooms
      .filter(({ typeIds }) => !roomTypeId || typeIds.includes(roomTypeId))
      .filter((room) => !busy.has(room.id))
      .map((room) => room.id)
  }

  private index<Holder extends { lessonIds: string[] }>(
    holders: Holder[],
    byLesson: Map<string, Holder[]>
  ) {
    for (const holder of holders)
      for (const id of holder.lessonIds) {
        const known = byLesson.get(id)
        if (known) known.push(holder)
        else byLesson.set(id, [holder])
      }
  }

  private placeOf(id: string, moves: Moves) {
    const moved = moves.get(id)
    return moved === undefined ? this.lessons.get(id)!.placement : moved
  }

  private meets(first: Placement | null, second: Placement) {
    if (!first || first.weekday !== second.weekday) return false
    return (first.weeks & second.weeks) !== 0 && crosses(first, second)
  }

  private checkActor(actor: Actor, moves: Moves) {
    const placed = actor.lessonIds.flatMap((id): Placed[] => {
      const place = this.placeOf(id, moves)
      return place ? [{ lesson: this.lessons.get(id)!, place }] : []
    })
    let rules = this.rulesOf.get(actor)
    if (!rules) {
      const { halfDays, siteOf } = this
      rules = new ActorRules(actor, { rules: this.data.rules, halfDays, siteOf })
      this.rulesOf.set(actor, rules)
    }
    const both = placed.every(({ place }) => place.weeks === 3)
    return (both ? [WEEKS[0]] : WEEKS).flatMap((week) =>
      rules.check(placed.filter(({ place }) => (place.weeks & week) !== 0))
    )
  }

  private checkRecess(id: string, moves: Moves): Issue[] {
    const place = this.placeOf(id, moves)
    const isFree = !this.data.rules.protectsRecess || this.lessons.get(id)!.canCrossRecess
    if (isFree || !place || !this.grid.crossesRecess(place)) return []
    return [{ code: 'recess', level: 'required', targetId: null, lessonIds: [id] }]
  }

  private checkStart(id: string, moves: Moves): Issue[] {
    const place = this.placeOf(id, moves)
    const { slotCount } = this.lessons.get(id)!
    if (!place || !this.grid.hasForbiddenStart(place, slotCount)) return []
    return [{ code: 'start', level: 'required', targetId: null, lessonIds: [id] }]
  }

  /**
   * A lesson without a room yet still needs one of its type: none may be free
   * during the whole lesson, or too few for all those that wait for one.
   */
  private checkRooms(id: string, moves: Moves): Issue[] {
    const { roomTypeId, roomIds } = this.lessons.get(id)!
    const place = this.placeOf(id, moves)
    if (!roomTypeId || roomIds.length > 0 || !place) return []
    const waiting = this.findWaiting(roomTypeId, place, moves)
    const starts = new Set(
      waiting.map(({ taken }) => Math.max(taken.startMinute, place.startMinute))
    )
    const crowds = WEEKS.filter((week) => (place.weeks & week) !== 0)
      .flatMap((weeks) =>
        [...starts].map((startMinute) => {
          const instant = { ...place, weeks, startMinute, endMinute: startMinute + 1 }
          const present = waiting.filter((other) => this.meets(other.taken, instant))
          return { present, isTooMany: present.length > this.freeRooms(id, instant, moves).length }
        })
      )
      .filter(({ isTooMany }) => isTooMany)
      .map(({ present }) => present.map((lesson) => lesson.id).toSorted())
    if (this.freeRooms(id, place, moves).length === 0) crowds.push([id])
    if (crowds.length === 0) return []
    const lessonIds = crowds.reduce((most, crowd) => (crowd.length > most.length ? crowd : most))
    return [{ code: 'no_room_left', level: 'required', targetId: roomTypeId, lessonIds }]
  }

  private findWaiting(roomTypeId: string, place: Placement, moves: Moves) {
    return this.data.lessons.flatMap((lesson) => {
      if (lesson.roomTypeId !== roomTypeId || lesson.roomIds.length > 0) return []
      const taken = this.placeOf(lesson.id, moves)
      return taken && this.meets(taken, place) ? [{ id: lesson.id, taken }] : []
    })
  }

  /**
   * Lessons that never have the same week cannot come one after the other: only
   * those of a block have to share it.
   */
  private checkLink({ kind, isRequired, lessonIds }: Link, moves: Moves): Issue[] {
    const members = lessonIds.flatMap((id) => {
      const place = this.placeOf(id, moves)
      return place ? [{ id, place }] : []
    })
    const isChain = kind === 'follow' || kind === 'ordered' || kind === 'no_follow'
    const pairs = members.flatMap((first, index) =>
      members.slice(index + 1, isChain ? index + 2 : undefined).map((second) => ({ first, second }))
    )
    return pairs
      .filter(({ first, second }) => this.breaksLink(kind, first.place, second.place))
      .map(({ first, second }) => ({
        code: `link_${kind}` as const,
        level: isRequired ? ('required' as const) : ('wished' as const),
        targetId: null,
        lessonIds: [first.id, second.id].toSorted(),
      }))
  }

  private breaksLink(kind: Link['kind'], first: Placement, second: Placement) {
    const isSameDay = first.weekday === second.weekday
    const isTogether = isSameDay && first.startMinute === second.startMinute
    const isSameWeek = (first.weeks & second.weeks) !== 0
    if (kind === 'together') return !isTogether || !isSameWeek
    if (!isSameWeek) return false
    switch (kind) {
      case 'follow':
        return !this.halfDays.follows(first, second)
      case 'no_follow':
        return this.halfDays.follows(first, second)
      case 'same_day':
        return !isSameDay
      case 'different_days':
        return isSameDay
      case 'ordered':
        return (
          first.weekday > second.weekday || (isSameDay && first.startMinute >= second.startMinute)
        )
    }
  }
}
