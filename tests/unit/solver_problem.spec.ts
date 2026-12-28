import { test } from '@japa/runner'
import DraftProblem, { type ProblemSource } from '#services/solver/draft_problem'
import { relax, type RuleFamily } from '#services/solver/relaxing'
import { listActors } from '#services/week_board/actors'
import type { BoardLesson, Rules } from '#services/week_board/types'
import { BOARD_SLOTS, boardData, boardLesson, placeAt } from '#tests/helpers/boards'

const DAY = '2027-09-01'
const link = (ownerId: string, linkedId: string, startsOn = DAY, endsOn: string | null = null) => ({
  ownerId,
  linkedId,
  startsOn,
  endsOn,
})

interface School {
  lessons: BoardLesson[]
  rules?: Partial<Rules>
  rooms?: { id: string; siteId: string; typeIds: string[]; capacity?: number | null }[]
  enrolments?: ReturnType<typeof link>[]
  teachings?: ReturnType<typeof link>[]
  plannedSize?: number | null
  isActive?: boolean
  isOld?: boolean
}

/**
 * Every lesson is one of maths, for the class 6A with the teacher "t"
 */
function build({
  lessons,
  rules,
  rooms = [],
  plannedSize = null,
  isActive = true,
  isOld = false,
  ...rest
}: School) {
  const { enrolments = [link('p', '6A')], teachings = [link('t', 'maths')] } = rest
  const people = lessons.map(({ id, roomIds }) => ({
    id,
    courseId: 'maths',
    groupIds: ['6A'],
    roomIds,
    teacherIds: null,
  }))
  const actors = listActors({ startsOn: DAY, endsOn: '2028-07-05' }, people, {
    enrolments,
    teachings,
  })
  const source: ProblemSource = {
    day: DAY,
    data: boardData({ lessons, rules, rooms, actors }),
    people,
    enrolments,
    teachings,
    rooms: rooms.map(({ id, capacity = 30 }) => ({ id, capacity, isActive })),
    groups: [{ id: '6A', plannedSize }],
  }
  return new DraftProblem(source, isOld).build()
}

const codesOf = (found: { code: string }[]) => found.map(({ code }) => code)

test.group('Solver problem', () => {
  test('gives other names at each request', ({ assert }) => {
    const [first, second] = [1, 2].map(() => build({ lessons: [boardLesson('l')] }).problem)
    assert.notEqual(first.sessions[0].id, second.sessions[0].id)
    assert.notInclude(JSON.stringify(first), '6A')
  })

  test('keeps nothing of the order of its own lists', ({ assert }) => {
    const ids = Array.from({ length: 12 }, (_, index) => `l${index}`)
    const lessons = ids.map((id, index) =>
      boardLesson(id, placeAt(1 + (index % 5), index % 6), {
        isLocked: true,
        roomIds: [`r${index}`],
        roomTypeId: 'lab',
      })
    )
    const { problem } = build({
      lessons,
      rooms: ids.map((_, index) => ({ id: `r${index}`, siteId: `s${index}`, typeIds: ['lab'] })),
    })
    const assertSorted = (names: string[]) => assert.deepEqual(names, names.toSorted())
    assertSorted(problem.locks.map(({ sessionId }) => sessionId))
    assertSorted(problem.travelTimes.map(({ siteIds }) => siteIds.join(' ')))
    for (const { siteIds } of problem.travelTimes) assertSorted(siteIds)
    for (const list of [problem.sessions, problem.rooms, problem.sites, problem.courses])
      assertSorted(list.map(({ id }) => id))
  })

  test('caps a travel that is longer than a lesson', ({ assert }) => {
    const { problem, leftOut } = build({
      lessons: [
        boardLesson('l', placeAt(1, 0), { roomTypeId: 'lab' }),
        boardLesson('m', placeAt(1, 2), { roomTypeId: 'gym' }),
      ],
      rooms: [
        { id: 'r1', siteId: 'north', typeIds: ['lab'] },
        { id: 'r2', siteId: 'south', typeIds: ['gym'] },
      ],
      rules: { travels: [{ siteId: 'north', otherSiteId: 'south', minutes: 90 }] },
    })
    assert.deepEqual(
      problem.travelTimes.map(({ minutes }) => minutes),
      [55]
    )
    assert.include(codesOf(leftOut), 'long_travel')
  })

  test('counts the pupils and the teachers of the first day', ({ assert }) => {
    const { problem } = build({
      lessons: [boardLesson('l')],
      enrolments: [
        link('p', '6A'),
        link('q', '6A'),
        link('gone', '6A', '2027-08-01', '2027-08-31'),
        link('later', '6A', '2027-10-01'),
      ],
      teachings: [link('t', 'maths', DAY, '2027-12-31'), link('u', 'maths', '2028-01-01')],
    })
    assert.deepEqual(
      problem.profiles.map(({ size }) => size),
      [2]
    )
    assert.lengthOf(problem.teachers, 1)
  })

  test('uses the expected number of an empty group only', ({ assert }) => {
    const lessons = [boardLesson('l')]
    const empty = build({ lessons, enrolments: [] })
    assert.deepEqual(empty.missing, [{ code: 'group_size', ids: ['6A'] }])
    const planned = build({ lessons, enrolments: [], plannedSize: 28 })
    assert.isEmpty(planned.missing)
    assert.equal(planned.problem.profiles[0].size, 28)
    assert.equal(build({ lessons, plannedSize: 28 }).problem.profiles[0].size, 1)
  })

  test('asks for the seats of the rooms that can be chosen, and no other', ({ assert }) => {
    const { missing, problem } = build({
      lessons: [boardLesson('l', null, { roomTypeId: 'lab' })],
      rooms: [
        { id: 'r1', siteId: 's', typeIds: ['lab'], capacity: null },
        { id: 'r2', siteId: 's', typeIds: ['gym'], capacity: null },
      ],
    })
    assert.deepEqual(missing, [{ code: 'room_capacity', ids: ['r1'] }])
    assert.lengthOf(problem.rooms, 1)
  })

  test('does not give a room out of use to another lesson', ({ assert }) => {
    const { problem, names } = build({
      lessons: [
        boardLesson('kept', placeAt(1, 0), { isLocked: true, roomIds: ['r'], roomTypeId: 'lab' }),
        boardLesson('other', null, { roomTypeId: 'lab' }),
      ],
      rooms: [{ id: 'r', siteId: 's', typeIds: ['lab'], capacity: null }],
      isActive: false,
    })
    const typeOf = (id: string) =>
      problem.sessions.find((session) => names.find(session.id)!.id === id)!.roomTypeId!
    assert.deepEqual(problem.rooms[0].typeIds, [typeOf('kept')])
    assert.notEqual(typeOf('other'), typeOf('kept'))
  })

  test('says which lessons have to be corrected first', ({ assert }) => {
    const { missing } = build({
      lessons: [
        boardLesson('a', placeAt(1, 0), { isLocked: true }),
        boardLesson('b', placeAt(1, 0), { isLocked: true }),
        boardLesson('c', placeAt(1, 0)),
        boardLesson('d', null, { goneTeacherIds: ['u'] }),
      ],
    })
    assert.deepEqual(missing, [
      { code: 'teacher_gone', ids: ['d'] },
      { code: 'locks_clash', ids: ['a', 'b'] },
    ])
    assert.deepEqual(codesOf(build({ lessons: [] }).missing), ['no_lessons'])
  })

  test('takes the time of a locked lesson out of the slots', ({ assert }) => {
    const { problem, leftOut } = build({
      lessons: [
        boardLesson('l'),
        boardLesson(
          'late',
          { weekday: 2, startMinute: 500, endMinute: 560, weeks: 3 },
          { isLocked: true }
        ),
      ],
    })
    assert.lengthOf(problem.sessions, 1)
    assert.deepEqual(problem.teachers[0].unavailable[0].slots, [0, 1])
    assert.deepEqual(problem.groups[0].unavailable[0].slots, [0, 1])
    assert.include(codesOf(leftOut), 'off_grid')
  })

  test('says what it leaves out for an older solver', ({ assert }) => {
    const hours = { weekday: 1, startMinute: 480, endMinute: 535 }
    const limit = { audience: 'teacher', targetId: null, value: 1 } as const
    const { leftOut, problem } = build({
      isOld: true,
      lessons: [boardLesson('l', null, { canChooseWeek: true, needsRoom: true })],
      rules: {
        unavailabilities: [
          { ...hours, targetId: 't', weeks: 1, isRequired: true },
          { ...hours, targetId: '6A', weeks: 3, isRequired: false },
          { ...hours, targetId: 't', weeks: 3, isRequired: false },
        ],
        limits: [
          { ...limit, kind: 'free_half_days', isRequired: true },
          { ...limit, kind: 'day_span', isRequired: false },
        ],
        gaps: [{ subjectId: 'maths', otherSubjectId: 'sport', kind: 'day', isRequired: true }],
        lunch: { startMinute: 700, endMinute: 800, freeMinutes: 45, isRequired: false },
      },
    })
    assert.sameMembers(codesOf(leftOut), [
      'half_days',
      'wished_limit',
      'weekly_hours',
      'wished_hours',
      'subject_gap',
      'wished_lunch',
      'no_room',
    ])
    assert.deepEqual(problem.limits, {})
    assert.lengthOf(problem.teachers[0].avoid, 1)
    assert.isEmpty(problem.teachers[0].unavailable)
  })

  test('sends the rules of each person', ({ assert }) => {
    const hours = { weekday: 1, startMinute: 480, endMinute: 535, isRequired: true }
    const limit = { targetId: null, isRequired: true } as const
    const { problem, leftOut } = build({
      lessons: [boardLesson('l', null, { canChooseWeek: true })],
      rules: {
        unavailabilities: [{ ...hours, targetId: 't', weeks: 1 }],
        limits: [
          { ...limit, audience: 'teacher', kind: 'free_half_days', value: 3 },
          { ...limit, audience: 'teacher', kind: 'worked_half_days', value: 8 },
          { ...limit, audience: 'class', kind: 'day_minutes', value: 300 },
          { ...limit, audience: 'class', kind: 'half_day_minutes', value: 180 },
        ],
      },
    })
    assert.isEmpty(leftOut)
    const [{ unavailable, limits }] = problem.teachers
    assert.deepEqual(unavailable[0].weekIds, [problem.cycle[0].id])
    assert.deepEqual(limits, { workedHalfDays: 7 })
    assert.deepEqual(problem.profiles[0].limits, { minutesPerDay: 300, minutesPerHalfDay: 180 })
    assert.equal(
      problem.days[0].slots.findIndex(({ opensHalfDay }) => opensHalfDay),
      4
    )
  })

  test('lets locked lessons stay beyond a limit', ({ assert }) => {
    const locked = { isLocked: true }
    const { problem } = build({
      lessons: [
        boardLesson('a', placeAt(1, 0), locked),
        boardLesson('b', placeAt(1, 1), locked),
        boardLesson('c'),
      ],
      rules: {
        limits: [
          { audience: 'teacher', targetId: null, kind: 'day_minutes', value: 60, isRequired: true },
        ],
        subjectLimits: [
          { subjectId: 'maths', groupId: null, dayLessons: 1, dayMinutes: null, isRequired: true },
        ],
        gaps: [{ subjectId: 'maths', otherSubjectId: 'maths', kind: 'day', isRequired: true }],
      },
    })
    assert.deepEqual(problem.teachers[0].limits, { minutesPerDay: 120 })
    assert.equal(problem.dayLimits![0].sessions, 2)
    assert.lengthOf(problem.relations!, 2)
  })

  test('keeps an empty group apart from the classes of its level', ({ assert }) => {
    const groups = [
      { id: '6A', kind: 'class', levelId: 'sixth', plannedSize: null },
      { id: '5A', kind: 'class', levelId: 'fifth', plannedSize: null },
      { id: 'latin', kind: 'group', levelId: 'sixth', plannedSize: 12 },
    ]
    const lessons = groups.map(({ id }) => boardLesson(id, null, { roomTypeId: 'usual' }))
    const enrolments = [link('p', '6A'), link('q', '5A')]
    const { problem, emptyGroupIds, names } = new DraftProblem({
      day: DAY,
      data: boardData({ lessons, rooms: [{ id: 'r', siteId: 's', typeIds: ['usual'] }] }),
      people: groups.map(({ id }) => ({
        id,
        courseId: id,
        groupIds: [id],
        roomIds: [],
        teacherIds: null,
      })),
      enrolments,
      teachings: [],
      rooms: [{ id: 'r', capacity: 12, isActive: true }],
      groups,
    }).build()
    assert.deepEqual(emptyGroupIds, ['latin'])
    const shared = problem.profiles.filter(({ groupIds }) => groupIds.length > 1)
    assert.deepEqual(
      shared.map(({ groupIds }) => groupIds.map((id) => names.find(id)!.id).toSorted()),
      [['6A', 'latin']]
    )
    assert.equal(problem.rooms[0].capacity, 13)
  })

  test('gives any room to a lesson that only needs one', ({ assert }) => {
    const rooms = [
      { id: 'r1', siteId: 's', typeIds: [] },
      { id: 'r2', siteId: 's', typeIds: [], capacity: null },
    ]
    const lessons = [boardLesson('l', null, { needsRoom: true }), boardLesson('outside')]
    const { problem, missing, leftOut } = build({ lessons, rooms })
    assert.deepEqual([missing, leftOut], [[], []])
    assert.lengthOf(problem.rooms, 1)
    assert.lengthOf(
      problem.sessions.filter(({ roomTypeId }) => roomTypeId),
      1
    )
    const without = build({ lessons })
    assert.isEmpty(without.problem.rooms)
    assert.deepEqual(without.leftOut, [{ code: 'no_room', count: 1 }])
  })

  test('turns the chosen families into wishes', ({ assert }) => {
    const source = (families: RuleFamily[]) => {
      const lessons = [boardLesson('l'), boardLesson('m')]
      const base = boardData({
        lessons,
        links: [{ id: 'k', kind: 'different_days', isRequired: true, lessonIds: ['l', 'm'] }],
        rules: {
          protectsRecess: true,
          unavailabilities: [
            {
              targetId: 'r',
              weekday: 1,
              startMinute: 480,
              endMinute: 535,
              weeks: 3,
              isRequired: true,
            },
          ],
          limits: [
            { audience: 'class', targetId: null, kind: 'last_end', value: 720, isRequired: true },
            { audience: 'class', targetId: null, kind: 'day_span', value: 300, isRequired: true },
          ],
          lunch: { startMinute: 700, endMinute: 800, freeMinutes: 45, isRequired: true },
        },
      })
      const empty = { people: [], enrolments: [], teachings: [], groups: [] }
      const rooms = [{ id: 'r', capacity: 10, isActive: true }]
      const { data, rooms: known } = relax({ ...empty, day: DAY, data: base, rooms }, families)
      const { rules, links } = data
      return [
        rules.unavailabilities[0].isRequired,
        ...rules.limits.map(({ isRequired }) => isRequired),
        links[0].isRequired,
        rules.lunch!.isRequired,
        rules.protectsRecess,
        known[0].capacity === 10,
      ]
    }
    assert.deepEqual(source([]), Array(7).fill(true))
    assert.deepEqual(source(['hours']), [false, false, true, true, true, true, true])
    assert.deepEqual(source(['days', 'links']), [true, true, false, false, true, true, true])
    assert.deepEqual(source(['lunch', 'recess', 'room_size']), [
      ...[true, true, true, true],
      ...[false, false, false],
    ])
  })

  test('sends a wish, and a rule set aside as a far stronger one', ({ assert }) => {
    const rules = {
      limits: [
        { audience: 'class', targetId: null, kind: 'day_minutes', value: 300, isRequired: true },
        { audience: 'class', targetId: null, kind: 'day_span', value: 400, isRequired: false },
      ],
    } satisfies Partial<Rules>
    const lessons = [boardLesson('l', null, { slotCount: 2 })]
    const source = (families: RuleFamily[]) =>
      relax(
        {
          day: DAY,
          data: boardData({
            slots: BOARD_SLOTS.map((slot) => ({
              ...slot,
              hasRecessAfter: slot.startMinute === 540,
            })),
            lessons,
            rules: { ...rules, protectsRecess: true },
          }),
          people: [{ id: 'l', courseId: 'c', groupIds: ['6A'], roomIds: [], teacherIds: null }],
          enrolments: [link('p', '6A')],
          teachings: [],
          rooms: [],
          groups: [{ id: '6A', plannedSize: null }],
        },
        families
      )
    const wishesOf = (families: RuleFamily[]) =>
      (new DraftProblem(source(families)).build().problem.wishes ?? [])
        .map(({ isStrong, rule }) => [isStrong, rule.kind, 'limits' in rule ? rule.limits : null])
        .toSorted()
    assert.deepEqual(wishesOf([]), [[false, 'limits', { spanMinutes: 400 }]])
    assert.deepEqual(wishesOf(['days', 'recess']), [
      [false, 'limits', { spanMinutes: 400 }],
      [true, 'limits', { minutesPerDay: 300 }],
      [true, 'uncut', null],
    ])
  })
})
