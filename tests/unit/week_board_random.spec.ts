import { test } from '@japa/runner'
import { GAP_KINDS } from '#models/subject_gap'
import WeekBoard, { type Moves } from '#services/week_board/board'
import type { Actor, BoardData, Limit, WeekBits } from '#services/week_board/types'
import { BOARD_SLOTS, boardData, boardLesson, placeAt } from '#tests/helpers/boards'
import { checkSimply } from '#tests/helpers/simple_check'

const ROUNDS = 150
const LESSONS = Array.from({ length: 14 }, (_, index) => `l${index}`)
const SUBJECTS = ['maths', 'sport', 'music']
const ROOMS = ['north', 'south']

/**
 * The same seed always gives the same draws: a failure can be run again.
 */
function createDraws(seed: number) {
  let state = seed * 2654435761
  const next = () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
  const below = (count: number) => Math.floor(next() * count)
  const pick = <Item>(items: readonly Item[]) => items[below(items.length)]
  const some = <Item>(items: readonly Item[], chance: number) => items.filter(() => next() < chance)
  return { below, pick, some, chance: (part: number) => next() < part }
}

function drawBoard(seed: number): BoardData {
  const { below, pick, some, chance } = createDraws(seed)
  const lessons = LESSONS.map((id) => {
    const slotCount = chance(0.25) ? 2 : 1
    const slot = pick(slotCount === 2 ? [0, 1, 2, 4] : [0, 1, 2, 3, 4, 5])
    const weeks = pick<WeekBits>([1, 2, 3, 3, 3])
    const place = chance(0.1) ? null : placeAt(1 + below(5), slot, weeks, slotCount)
    const subjectId = pick(SUBJECTS)
    return boardLesson(id, place, { slotCount, subjectId, weeks, roomIds: [pick(ROOMS)] })
  })
  const actors: Actor[] = [
    { kind: 'teacher', ids: ['t'], lessonIds: some(LESSONS, 0.5) },
    { kind: 'teacher', ids: ['u'], lessonIds: some(LESSONS, 0.5) },
    { kind: 'pupils', ids: ['class', 'option'], lessonIds: some(LESSONS, 0.6) },
    { kind: 'pupils', ids: ['class'], lessonIds: some(LESSONS, 0.4) },
    ...ROOMS.map((id) => ({
      kind: 'room' as const,
      ids: [id],
      lessonIds: lessons.filter(({ roomIds }) => roomIds[0] === id).map((lesson) => lesson.id),
    })),
  ]
  const values: Record<Limit['kind'], number> = {
    day_minutes: 60 * (2 + below(4)),
    half_day_minutes: 60 * (1 + below(3)),
    day_span: 100 * (1 + below(4)),
    first_start: pick([480, 540, 600]),
    last_end: pick([700, 865, 925]),
    free_half_days: below(9),
    worked_half_days: 1 + below(8),
  }
  const kinds = Object.keys(values) as Limit['kind'][]
  const limits = (['teacher', 'class'] as const).flatMap((audience) =>
    some(kinds, 0.4).flatMap((kind): Limit[] => {
      const school = { audience, targetId: null, kind, value: values[kind], isRequired: true }
      const targetId = audience === 'teacher' ? 't' : 'option'
      return chance(0.3) ? [school, { ...school, targetId, value: null }] : [school]
    })
  )
  return boardData({
    lessons,
    actors,
    rooms: ROOMS.map((id) => ({ id, siteId: id, typeIds: [] })),
    rules: {
      limits,
      unavailabilities: some(['t', 'class', 'option', 'north'], 0.5).map((targetId) => ({
        targetId,
        weekday: 1 + below(5),
        startMinute: 480 + below(300),
        endMinute: 800 + below(100),
        weeks: pick<WeekBits>([1, 2, 3]),
        isRequired: chance(0.5),
      })),
      subjectLimits: some(SUBJECTS, 0.4).map((subjectId) => ({
        subjectId,
        groupId: null,
        dayLessons: 1 + below(2),
        dayMinutes: null,
        isRequired: true,
      })),
      gaps: some(GAP_KINDS, 0.3).map((kind) => ({
        subjectId: pick(SUBJECTS),
        otherSubjectId: pick(SUBJECTS),
        kind,
        isRequired: true,
      })),
      lunch: chance(0.5)
        ? { startMinute: 660, endMinute: 840, freeMinutes: 60 + below(60), isRequired: true }
        : null,
      travels: chance(0.5) ? [{ siteId: 'north', otherSiteId: 'south', minutes: 30 }] : [],
    },
  })
}

const seeds = Array.from({ length: ROUNDS }, (_, index) => index + 1)

test.group('Week board | random timetables', () => {
  test('are judged like a simple check made minute by minute', ({ assert }) => {
    const seen = new Set<string>()
    for (const seed of seeds) {
      const data = drawBoard(seed)
      const issues = new WeekBoard(data).check()
      const codes = [...new Set(issues.map(({ code }) => code))].toSorted()
      assert.deepEqual(codes, checkSimply(data) as typeof codes, `seed ${seed}`)
      for (const code of codes) seen.add(code)
    }
    assert.isAtLeast(seen.size, 18)
  })

  test('give for each place what a whole check would say', ({ assert }) => {
    for (const seed of seeds.slice(0, 40)) {
      const data = drawBoard(seed)
      const board = new WeekBoard(data)
      const id = LESSONS[seed % LESSONS.length]
      const places = board.placesOf(id)
      const lesson = board.lessons.get(id)!
      const fitting = BOARD_SLOTS.filter(
        ({ weekday, startMinute }) =>
          board.grid.endOf(weekday, startMinute, lesson.slotCount) !== null
      )
      assert.lengthOf(places, fitting.length)
      for (const { place, issues } of places) {
        const moved = data.lessons.map((other) =>
          other.id === id ? { ...other, placement: place } : other
        )
        const whole = new WeekBoard({ ...data, lessons: moved }).check()
        const moves: Moves = new Map([[id, place]])
        assert.deepEqual(
          issues,
          whole.filter(({ lessonIds }) => lessonIds.includes(id)),
          `seed ${seed}`
        )
        assert.deepEqual(board.issuesOf(LESSONS, moves), whole, `seed ${seed}`)
      }
    }
  })
})
