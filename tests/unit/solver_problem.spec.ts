import { test } from '@japa/runner'
import DraftProblem, { type ProblemSource } from '#services/solver/draft_problem'
import { listActors } from '#services/week_board/actors'
import type { BoardLesson, Rules } from '#services/week_board/types'
import { boardData, boardLesson, placeAt } from '#tests/helpers/boards'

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
  return new DraftProblem(source).build()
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

  test('says what it leaves out', ({ assert }) => {
    const hours = { weekday: 1, startMinute: 480, endMinute: 535 }
    const limit = { audience: 'teacher', targetId: null, value: 1 } as const
    const { leftOut, problem } = build({
      lessons: [boardLesson('l', null, { canChooseWeek: true })],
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
})
