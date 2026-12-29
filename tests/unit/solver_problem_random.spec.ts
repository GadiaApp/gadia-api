import { test } from '@japa/runner'
import type { SolverPlacement, SolverProblem } from '#contracts/solver'
import DraftProblem, { type ProblemSource } from '#services/solver/draft_problem'
import type SolverNames from '#services/solver/solver_names'
import { listActors } from '#services/week_board/actors'
import WeekBoard from '#services/week_board/board'
import type { BoardLesson, Limit, Link, Rules, WeekBits } from '#services/week_board/types'
import { BOARD_SLOTS, boardLesson, NO_RULES, placeAt } from '#tests/helpers/boards'
import { createDraws } from '#tests/helpers/draws'
import { brokenRules } from '#tests/helpers/solver_rules'
import { missesWishes } from '#tests/helpers/solver_wishes'

const ROUNDS = 800
const DAY = '2027-09-01'
const YEAR = { startsOn: DAY, endsOn: '2028-07-05' }
const GROUPS = ['6A', '6B', 'latin', 'half']
const COURSES = [
  { id: 'c1', subjectId: 'maths', groupIds: ['6A'], teacherIds: ['t'] },
  { id: 'c2', subjectId: 'maths', groupIds: ['6B'], teacherIds: ['u'] },
  { id: 'c3', subjectId: 'latin', groupIds: ['latin'], teacherIds: ['t'] },
  { id: 'c4', subjectId: 'sport', groupIds: ['6A', '6B'], teacherIds: ['u', 'v'] },
  { id: 'c5', subjectId: 'music', groupIds: ['half'], teacherIds: ['v'] },
]
const TEACHERS = ['t', 'u', 'v']
const ROOMS = [
  { id: 'r1', siteId: 'north', typeIds: ['usual'] },
  { id: 'r2', siteId: 'north', typeIds: ['usual', 'lab'] },
  { id: 'gym', siteId: 'south', typeIds: ['sport'] },
]
const link = (ownerId: string, linkedId: string) => ({
  ownerId,
  linkedId,
  startsOn: DAY,
  endsOn: null,
})
const ENROLMENTS = [
  link('p1', '6A'),
  link('p2', '6A'),
  link('p2', 'latin'),
  link('p3', '6B'),
  link('p3', 'latin'),
  link('p4', '6A'),
  link('p4', 'half'),
]
const TEACHINGS = COURSES.flatMap(({ id, teacherIds }) =>
  teacherIds.map((teacherId) => link(teacherId, id))
)

/**
 * What is still sent in a looser way: a long travel, and a link between different weeks.
 * The rules between lessons also ignore a locked one that is not on the slots.
 */
const LOOSE = new Set<string>(['travel', 'link_together', 'link_follow'])

/**
 * Nothing is left to decide between two locked lessons: their relation is not sent
 */
const isPair = (code: string) => code.startsWith('gap_') || code.startsWith('link_')

type Person = ProblemSource['people'][number]

/**
 * A school whose timetable respects every rule: what would break one is not kept.
 */
function drawValidDraft(seed: number): ProblemSource {
  const { below, pick, chance } = createDraws(seed)
  let lessons: BoardLesson[] = []
  let people: Person[] = []
  let rules: Rules = NO_RULES
  let links: Link[] = []
  const source = (): ProblemSource => ({
    day: DAY,
    data: {
      slots: BOARD_SLOTS,
      lessons,
      actors: listActors(YEAR, people, { enrolments: ENROLMENTS, teachings: TEACHINGS }),
      rooms: ROOMS,
      rules,
      links,
    },
    people,
    enrolments: ENROLMENTS,
    teachings: TEACHINGS,
    rooms: ROOMS.map(({ id }) => ({ id, capacity: id === 'gym' ? 1 : 100, isActive: true })),
    groups: GROUPS.map((id) => ({ id, plannedSize: null })),
  })
  const isValid = () =>
    new WeekBoard(source().data).check().every(({ level }) => level === 'wished')
  const attempt = (change: () => void) => {
    const before = { lessons, people, rules, links }
    change()
    if (!isValid()) ({ lessons, people, rules, links } = before)
  }

  const hasWeeks = chance(0.7)
  for (let index = 0; index < 22; index++) {
    attempt(() => {
      const course = pick(COURSES)
      const id = `l${index}`
      const slotCount = chance(0.25) ? 2 : 1
      const slot = pick(slotCount === 2 ? [0, 1, 2, 4] : [0, 1, 2, 3, 4, 5])
      const weeks = hasWeeks ? pick<WeekBits>([1, 2, 3, 3]) : 3
      const canChooseWeek = weeks !== 3 && chance(0.4)
      const isLocked = chance(0.3)
      const place = placeAt(1 + below(3), slot, weeks, slotCount)
      const onGrid = lessons.filter(({ placement }) => placement!.startMinute % 10 === 0)
      const near = onGrid.length > 0 && chance(0.4) ? pick(onGrid).placement : null
      const follows =
        near &&
        BOARD_SLOTS.find(
          ({ weekday, startMinute }) => weekday === near.weekday && startMinute >= near.endMinute
        )
      const beside = near && (chance(0.5) ? near : follows)
      const placement =
        beside && slotCount === 1
          ? {
              ...place,
              weekday: near.weekday,
              startMinute: beside.startMinute,
              endMinute: beside.startMinute + 55,
            }
          : place
      const placed =
        isLocked && chance(0.1)
          ? { ...placement, startMinute: placement.startMinute + 5 }
          : placement
      const room = pick([...ROOMS, null])
      const isKept = room?.id === 'gym' || (room && (isLocked || chance(0.2)))
      const roomTypeId =
        room && isKept ? pick([null, 'usual', 'sport']) : (room?.typeIds[0] ?? null)
      const typeId = room?.id === 'gym' && roomTypeId === 'sport' ? null : roomTypeId
      lessons = [
        ...lessons,
        boardLesson(id, placed, {
          slotCount,
          weeks: canChooseWeek ? 3 : weeks,
          canChooseWeek,
          isLocked,
          subjectId: course.subjectId,
          countedMinutes: slotCount * pick([60, 60, 55, 50]),
          roomIds: room ? [room.id] : [],
          roomTypeId: typeId,
        }),
      ]
      const groupIds =
        course.groupIds.length > 1 && chance(0.5) ? [pick(course.groupIds)] : course.groupIds
      people = [
        ...people,
        { id, courseId: course.id, groupIds, roomIds: room ? [room.id] : [], teacherIds: null },
      ]
    })
  }

  for (let index = 0; index < 60; index++) {
    attempt(() => {
      const isRequired = chance(0.8)
      switch (below(8)) {
        case 0: {
          const audience = pick(['teacher', 'class'] as const)
          const targetId = chance(0.4) ? pick(audience === 'teacher' ? TEACHERS : GROUPS) : null
          const kind = pick<Limit['kind']>([
            'day_minutes',
            'day_span',
            'first_start',
            'last_end',
            'half_day_minutes',
            'free_half_days',
            'worked_half_days',
          ])
          const value = {
            day_minutes: 50 * (1 + below(6)),
            day_span: 55 * (1 + below(8)),
            first_start: pick([480, 540, 600]),
            last_end: pick([720, 865, 925]),
            half_day_minutes: 60 * (1 + below(4)),
            free_half_days: 1 + below(8),
            worked_half_days: 1 + below(8),
          }[kind as 'day_span']
          const isKnown = rules.limits.some(
            (limit) =>
              limit.audience === audience && limit.targetId === targetId && limit.kind === kind
          )
          if (isKnown) return
          const limit = {
            audience,
            targetId,
            kind,
            isRequired,
            value: targetId && chance(0.2) ? null : value,
          }
          rules = { ...rules, limits: [...rules.limits, limit] }
          return
        }
        case 1: {
          const { weekday, startMinute } = pick(BOARD_SLOTS)
          const hours = {
            targetId: pick([...TEACHERS, ...GROUPS, 'r1', 'r2', 'gym']),
            weekday,
            startMinute: startMinute - pick([0, 10]),
            endMinute: startMinute + pick([30, 55, 120]),
            weeks: pick<WeekBits>([1, 2, 3, 3]),
            isRequired,
          }
          rules = { ...rules, unavailabilities: [...rules.unavailabilities, hours] }
          return
        }
        case 2: {
          const subjectId = pick(COURSES).subjectId
          const groupId = chance(0.3) ? pick(GROUPS) : null
          if (
            rules.subjectLimits.some(
              (rule) => rule.subjectId === subjectId && rule.groupId === groupId
            )
          )
            return
          const limit = {
            subjectId,
            groupId,
            dayLessons: 1 + below(2),
            dayMinutes: chance(0.3) ? 60 * (1 + below(3)) : null,
            isRequired,
          }
          rules = { ...rules, subjectLimits: [...rules.subjectLimits, limit] }
          return
        }
        case 3: {
          rules = {
            ...rules,
            lunch: { startMinute: 660, endMinute: 870, freeMinutes: 30 + below(100), isRequired },
          }
          return
        }
        case 4: {
          rules = {
            ...rules,
            travels: [{ siteId: 'south', otherSiteId: 'north', minutes: pick([5, 15, 60, 90]) }],
          }
          return
        }
        case 5: {
          const gap = {
            subjectId: pick(COURSES).subjectId,
            otherSubjectId: pick(COURSES).subjectId,
            kind: pick(['half_day', 'day', 'two_days', 'before', 'no_follow'] as const),
            isRequired,
          }
          rules = { ...rules, gaps: [...rules.gaps, gap] }
          return
        }
        case 6: {
          const lessonIds = lessons
            .toSorted(() => below(3) - 1)
            .slice(0, 2 + below(2))
            .map(({ id }) => id)
          if (lessonIds.length < 2) return
          const kinds = ['same_day', 'different_days', 'ordered', 'no_follow'] as const
          links = [...links, { id: `k${index}`, kind: pick(kinds), isRequired, lessonIds }]
          return
        }
        default: {
          if (lessons.length < 3) return
          const first = pick(lessons)
          const kind = pick(['together', 'follow'] as const)
          const others = lessons.filter(({ id, placement }) => {
            if (id === first.id || placement!.weekday !== first.placement!.weekday) return false
            const gap = placement!.startMinute - first.placement!.startMinute
            return kind === 'together' ? gap === 0 : gap > 0 && gap <= 200
          })
          if (others.length === 0) return
          const lessonIds = [first.id, pick(others).id]
          links = [...links, { id: `k${index}`, kind, isRequired, lessonIds }]
        }
      }
    })
  }
  return source()
}

/**
 * The timetable of the draft, as if the solver had found it.
 */
function placementsOf(problem: SolverProblem, names: SolverNames, { data }: ProblemSource) {
  return problem.sessions.map((session): SolverPlacement => {
    const lesson = data.lessons.find(({ id }) => id === names.find(session.id)!.id)!
    const { weekday, startMinute, weeks } = lesson.placement!
    const day = BOARD_SLOTS.filter((slot) => slot.weekday === weekday)
    const bits = problem.cycle.length === 1 ? [3] : [1, 2]
    return {
      sessionId: session.id,
      dayId: names.of('day', String(weekday)),
      firstSlot: day.findIndex((slot) => slot.startMinute === startMinute),
      weekIds: problem.cycle.filter((_, index) => (bits[index] & weeks) !== 0).map(({ id }) => id),
      ...(session.roomTypeId && { roomId: names.of('room', lesson.roomIds[0]) }),
    }
  })
}

test.group('Solver problem | random schools', () => {
  test('never has a rule stricter than those of Gadia', ({ assert }) => {
    const seen = new Map<string, number>()
    const note = (name: string, isThere: boolean) =>
      seen.set(name, (seen.get(name) ?? 0) + Number(isThere))
    for (let seed = 1; seed <= ROUNDS; seed++) {
      const isOld = seed % 2 === 0
      const source = drawValidDraft(seed)
      const { problem, names, missing } = new DraftProblem(source, isOld).build()
      assert.deepEqual(missing, [], `seed ${seed}`)
      const broken = brokenRules(problem, placementsOf(problem, names, source))
      assert.deepEqual(broken, [], `seed ${seed}`)

      const { limits } = problem
      for (const name of [
        'teacherSlotsPerDay',
        'teacherSpanMinutes',
        'profileSlotsPerDay',
        'profileSpanMinutes',
        'courseSessionsPerDay',
        'lunch',
      ] as const)
        note(name, limits[name] !== undefined)
      note('alignments', problem.alignments.length > 0)
      note('sequences', problem.sequences.length > 0)
      note('locks', problem.locks.length > 0)
      note('off the grid', problem.sessions.length < source.data.lessons.length)
      note(
        'travel',
        problem.travelTimes.some(({ minutes }) => minutes > 0)
      )
      for (const kind of ['teachers', 'groups', 'rooms'] as const)
        note(
          `closed ${kind}`,
          problem[kind].some(({ unavailable }) => unavailable.length > 0)
        )
      note('two weeks', problem.cycle.length === 2)
      const people = [...problem.teachers, ...problem.profiles]
      for (const name of [
        'minutesPerDay',
        'minutesPerHalfDay',
        'spanMinutes',
        'workedHalfDays',
      ] as const)
        note(
          name,
          people.some((person) => person.limits?.[name] !== undefined)
        )
      for (const { kind } of problem.relations ?? []) note(kind, true)
      note('day limits', (problem.dayLimits ?? []).length > 0)
      note(
        'weekly hours',
        problem.teachers.some(({ unavailable }) => unavailable.some(({ weekIds }) => weekIds))
      )
    }
    for (const [name, count] of seen) assert.isAtLeast(count, 5, name)
  }).timeout(60_000)

  test('leaves neither a rule nor a wish to chance', ({ assert }) => {
    let refusedCount = 0
    let acceptedCount = 0
    let missedCount = 0
    for (let seed = 1; seed <= ROUNDS; seed++) {
      const { below, pick } = createDraws(seed + ROUNDS)
      const valid = drawValidDraft(seed)
      const movable = valid.data.lessons.filter(({ isLocked }) => !isLocked)
      if (movable.length === 0) continue
      const moved = pick(movable)
      const { slotCount, placement } = moved
      const slot = pick(slotCount === 2 ? [0, 1, 2, 4] : [0, 1, 2, 3, 4, 5])
      const next = placeAt(1 + below(5), slot, placement!.weeks, slotCount)
      const lessons = valid.data.lessons.map((lesson) =>
        lesson === moved ? { ...lesson, placement: next } : lesson
      )
      const source = { ...valid, data: { ...valid.data, lessons } }
      const draft = new DraftProblem(source)
      const { problem, names } = draft.build()
      const locked = new Set(lessons.filter((one) => one.isLocked).map(({ id }) => id))
      const unknown = new Set(draft.offGrid.map(({ lesson }) => lesson.id))
      if (brokenRules(problem, placementsOf(problem, names, source)).length > 0) {
        refusedCount++
        continue
      }
      acceptedCount++
      const issues = new WeekBoard(source.data)
        .check()
        .filter(({ lessonIds }) => !lessonIds.some((id) => unknown.has(id)))
        .filter(({ code, lessonIds }) => !isPair(code) || !lessonIds.every((id) => locked.has(id)))
      const required = issues.filter(({ level, code }) => level !== 'wished' && !LOOSE.has(code))
      assert.deepEqual(required, [], `seed ${seed}`)
      if (unknown.size > 0) continue
      const isMissed = missesWishes(problem, placementsOf(problem, names, source))
      const wished = issues.filter(({ level }) => level === 'wished')
      if (!isMissed && wished.length > 0 && wished.every(({ code }) => LOOSE.has(code))) continue
      assert.equal(isMissed, wished.length > 0, `seed ${seed}: ${JSON.stringify(wished)}`)
      missedCount += Number(isMissed)
    }
    assert.isAbove(refusedCount, 50)
    assert.isAbove(acceptedCount, 50)
    assert.isAbove(missedCount, 50)
    assert.isBelow(missedCount, acceptedCount - 20)
  }).timeout(60_000)
})
