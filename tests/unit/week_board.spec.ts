import { test } from '@japa/runner'
import { listActors, listSituations } from '#services/week_board/actors'
import WeekBoard from '#services/week_board/board'
import type { BoardData, Limit } from '#services/week_board/types'
import { boardData, boardLesson, placeAt, pupils, teacher } from '#tests/helpers/boards'

const codesOf = (data: BoardData) => new WeekBoard(data).check().map(({ code }) => code)

const limit = (values: Partial<Limit>): Limit => ({
  audience: 'teacher',
  targetId: null,
  kind: 'day_minutes',
  value: 60,
  isRequired: true,
  ...values,
})

test.group('Week board | conflicts', () => {
  test('are found for a teacher, pupils and a room', ({ assert }) => {
    const lessons = [
      boardLesson('a', placeAt(1, 0), { roomIds: ['r'] }),
      boardLesson('b', placeAt(1, 0), { roomIds: ['r'] }),
    ]
    const actors = [
      teacher('t', 'a', 'b'),
      pupils(['g'], 'a', 'b'),
      { kind: 'room' as const, ids: ['r'], lessonIds: ['a', 'b'] },
    ]
    const issues = new WeekBoard(boardData({ lessons, actors })).check()
    assert.sameMembers(
      issues.map(({ code }) => code),
      ['teacher_busy', 'pupils_busy', 'room_busy']
    )
    for (const { level, lessonIds } of issues) {
      assert.equal(level, 'conflict')
      assert.deepEqual(lessonIds, ['a', 'b'])
    }
  })

  test('need the same week and hours that cross', ({ assert }) => {
    const check = (first: ReturnType<typeof placeAt>, second: ReturnType<typeof placeAt>) =>
      codesOf(
        boardData({
          lessons: [boardLesson('a', first), boardLesson('b', second)],
          actors: [teacher('t', 'a', 'b')],
        })
      )
    assert.deepEqual(check(placeAt(1, 0, 1), placeAt(1, 0, 2)), [])
    assert.deepEqual(check(placeAt(1, 0, 1), placeAt(1, 0, 3)), ['teacher_busy'])
    assert.deepEqual(check(placeAt(1, 0), placeAt(1, 1)), [])
    assert.deepEqual(check(placeAt(1, 0, 3, 2), placeAt(1, 1)), ['teacher_busy'])
    assert.deepEqual(check(placeAt(1, 0), placeAt(2, 0)), [])
  })
})

test.group('Week board | rules', () => {
  test('an exception replaces the value of the school, even without a value', ({ assert }) => {
    const lessons = [boardLesson('a', placeAt(1, 0)), boardLesson('b', placeAt(1, 1))]
    const actors = [teacher('t', 'a', 'b')]
    const check = (...limits: Limit[]) => codesOf(boardData({ lessons, actors, rules: { limits } }))
    assert.deepEqual(check(limit({})), ['day_minutes'])
    assert.deepEqual(check(limit({}), limit({ targetId: 't', value: 120 })), [])
    assert.deepEqual(check(limit({}), limit({ targetId: 't', value: null })), [])
    assert.deepEqual(check(limit({}), limit({ targetId: 'other', value: null })), ['day_minutes'])
    assert.deepEqual(check(limit({ audience: 'class' })), [])
  })

  test('each kind of limit is checked', ({ assert }) => {
    const lessons = [
      boardLesson('a', placeAt(1, 0)),
      boardLesson('b', placeAt(1, 1)),
      boardLesson('c', placeAt(1, 5)),
      boardLesson('d', placeAt(2, 0)),
    ]
    const actors = [teacher('t', 'a', 'b', 'c', 'd')]
    const check = (kind: Limit['kind'], value: number) =>
      codesOf(boardData({ lessons, actors, rules: { limits: [limit({ kind, value })] } }))
    for (const [kind, refused, accepted] of [
      ['day_minutes', 179, 180],
      ['half_day_minutes', 119, 120],
      ['day_span', 444, 445],
      ['last_end', 924, 925],
      ['worked_half_days', 2, 3],
    ] as const) {
      assert.deepEqual(new Set(check(kind, refused)), new Set([kind]), kind)
      assert.deepEqual(check(kind, accepted), [], kind)
    }
    assert.deepEqual(check('first_start', 481), ['first_start', 'first_start'])
    assert.deepEqual(check('first_start', 480), [])
    assert.deepEqual(check('free_half_days', 8), ['free_half_days'])
    assert.deepEqual(check('free_half_days', 7), [])
  })

  test('hours, lunch and travels are respected', ({ assert }) => {
    const lessons = [
      boardLesson('a', placeAt(1, 3), { roomIds: ['north'] }),
      boardLesson('b', placeAt(1, 4), { roomIds: ['south'] }),
    ]
    const actors = [teacher('t', 'a', 'b')]
    const rooms = [
      { id: 'north', siteId: 'n', typeIds: [] },
      { id: 'south', siteId: 's', typeIds: [] },
    ]
    const check = (rules: Partial<BoardData['rules']>) =>
      codesOf(boardData({ lessons, actors, rooms, rules }))
    const hours = { targetId: 't', weekday: 1, startMinute: 700, endMinute: 720, isRequired: false }
    assert.deepEqual(check({ unavailabilities: [{ ...hours, weeks: 1 }] }), ['unavailable'])
    const lunch = { startMinute: 690, endMinute: 840, isRequired: true }
    assert.deepEqual(check({ lunch: { ...lunch, freeMinutes: 85 } }), [])
    assert.deepEqual(check({ lunch: { ...lunch, freeMinutes: 86 } }), ['lunch'])
    const travel = { siteId: 'n', otherSiteId: 's' }
    assert.deepEqual(check({ travels: [{ ...travel, minutes: 85 }] }), [])
    assert.deepEqual(check({ travels: [{ ...travel, minutes: 86 }] }), ['travel'])
  })

  test('subjects are limited in a day and kept apart', ({ assert }) => {
    const lessons = [
      boardLesson('a', placeAt(1, 0)),
      boardLesson('b', placeAt(1, 1)),
      boardLesson('c', placeAt(1, 2), { subjectId: 'sport' }),
    ]
    const actors = [pupils(['g'], 'a', 'b', 'c')]
    const check = (rules: Partial<BoardData['rules']>) =>
      new Set(codesOf(boardData({ lessons, actors, rules })))
    const day = { subjectId: 'maths', groupId: null, dayMinutes: null, isRequired: true }
    assert.deepEqual(
      check({ subjectLimits: [{ ...day, dayLessons: 1 }] }),
      new Set(['subject_day'])
    )
    assert.deepEqual(check({ subjectLimits: [{ ...day, dayLessons: 2 }] }), new Set())
    const own = { ...day, groupId: 'g', dayLessons: null }
    assert.deepEqual(check({ subjectLimits: [{ ...day, dayLessons: 1 }, own] }), new Set())

    const gap = { subjectId: 'maths', otherSubjectId: 'sport', isRequired: false }
    for (const kind of ['half_day', 'day', 'two_days', 'no_follow'] as const)
      assert.deepEqual(check({ gaps: [{ ...gap, kind }] }), new Set([`gap_${kind}`]))
    assert.deepEqual(check({ gaps: [{ ...gap, kind: 'before' }] }), new Set())
    const reverse = { ...gap, subjectId: 'sport', otherSubjectId: 'maths' }
    assert.deepEqual(check({ gaps: [{ ...reverse, kind: 'before' }] }), new Set(['gap_before']))
    assert.deepEqual(check({ gaps: [{ ...reverse, kind: 'no_follow' }] }), new Set())
  })

  test('links between lessons are checked', ({ assert }) => {
    const check = (kind: BoardData['links'][number]['kind'], second: ReturnType<typeof placeAt>) =>
      codesOf(
        boardData({
          lessons: [boardLesson('a', placeAt(1, 1)), boardLesson('b', second)],
          links: [{ id: 'l', kind, isRequired: true, lessonIds: ['a', 'b'] }],
        })
      )
    assert.deepEqual(check('together', placeAt(1, 1)), [])
    assert.deepEqual(check('together', placeAt(1, 2)), ['link_together'])
    assert.deepEqual(check('follow', placeAt(1, 2)), [])
    assert.deepEqual(check('follow', placeAt(1, 0)), ['link_follow'])
    assert.deepEqual(check('no_follow', placeAt(1, 2)), ['link_no_follow'])
    assert.deepEqual(check('no_follow', placeAt(1, 3)), [])
    assert.deepEqual(check('same_day', placeAt(2, 1)), ['link_same_day'])
    assert.deepEqual(check('different_days', placeAt(1, 5)), ['link_different_days'])
    assert.deepEqual(check('ordered', placeAt(1, 0)), ['link_ordered'])
    assert.deepEqual(check('ordered', placeAt(2, 0)), [])
  })

  test('lessons without a room count those that are left', ({ assert }) => {
    const values = { roomTypeId: 'lab' }
    const rooms = ['x', 'y'].map((id) => ({ id, siteId: 's', typeIds: ['lab'] }))
    const check = (...places: ReturnType<typeof placeAt>[]) =>
      new WeekBoard(
        boardData({
          lessons: places.map((place, index) =>
            boardLesson(`l${index}`, place, {
              ...values,
              slotCount: place.endMinute - place.startMinute > 55 ? 2 : 1,
            })
          ),
          rooms,
        })
      ).check()
    assert.deepEqual(check(placeAt(1, 0), placeAt(1, 0)), [])
    assert.deepEqual(check(placeAt(1, 0, 3, 2), placeAt(1, 0), placeAt(1, 1)), [])
    assert.deepEqual(check(placeAt(1, 0, 1), placeAt(1, 0, 2), placeAt(1, 0)), [])
    const [issue, ...others] = check(placeAt(1, 0), placeAt(1, 0), placeAt(1, 0))
    assert.deepEqual(others, [])
    assert.containsSubset(issue, { code: 'no_room_left', lessonIds: ['l0', 'l1', 'l2'] })
  })
})

test.group('Week board | places', () => {
  test('say what is free, discouraged and impossible', ({ assert }) => {
    const board = new WeekBoard(
      boardData({
        lessons: [boardLesson('a'), boardLesson('b', placeAt(1, 0))],
        actors: [teacher('t', 'a', 'b')],
        rules: {
          unavailabilities: [
            {
              targetId: 't',
              weekday: 2,
              startMinute: 480,
              endMinute: 535,
              weeks: 3,
              isRequired: false,
            },
          ],
        },
      })
    )
    const places = board.placesOf('a')
    assert.lengthOf(places, 30)
    const stateAt = (weekday: number, startMinute: number) =>
      places.find(({ place }) => place.weekday === weekday && place.startMinute === startMinute)
    assert.equal(stateAt(1, 480)!.state, 'impossible')
    assert.deepEqual(stateAt(1, 480)!.issues[0].lessonIds, ['a', 'b'])
    assert.equal(stateAt(2, 480)!.state, 'discouraged')
    assert.equal(stateAt(3, 480)!.state, 'free')
  })

  test('never cut a long lesson, and offer both weeks when one is to choose', ({ assert }) => {
    const board = new WeekBoard(
      boardData({
        lessons: [
          boardLesson('long', null, { slotCount: 2 }),
          boardLesson('either', null, { canChooseWeek: true }),
        ],
      })
    )
    assert.lengthOf(board.placesOf('long'), 20)
    const places = board.placesOf('either')
    assert.lengthOf(places, 60)
    assert.sameMembers([...new Set(places.map(({ place }) => place.weeks))], [1, 2])
  })

  test('move a required block as one, and exchange only lessons alike', ({ assert }) => {
    const link = { id: 'l', kind: 'together' as const, isRequired: true, lessonIds: ['a', 'b'] }
    const lessons = [
      boardLesson('a', placeAt(1, 0)),
      boardLesson('b', placeAt(1, 0)),
      boardLesson('c', placeAt(2, 0)),
      boardLesson('d', placeAt(3, 0)),
      boardLesson('e', placeAt(3, 1), { isLocked: true }),
      boardLesson('f', placeAt(4, 0, 3, 2), { slotCount: 2 }),
    ]
    const actors = [teacher('t', 'b', 'c')]
    const board = new WeekBoard(boardData({ lessons, actors, links: [link] }))
    const onTuesday = board
      .placesOf('a')
      .find(({ place }) => place.weekday === 2 && place.startMinute === 480)
    assert.equal(onTuesday!.state, 'impossible')
    assert.deepEqual(onTuesday!.issues[0].lessonIds, ['b', 'c'])
    assert.deepEqual(
      board.exchangesOf('c').map(({ lessonId, state }) => [lessonId, state]),
      [['d', 'free']]
    )
    assert.deepEqual(board.exchangesOf('a'), [])
  })
})

test.group('Week board | actors', () => {
  const period = { startsOn: '2026-09-01', endsOn: '2027-06-30' }
  const link = (linkedId: string, startsOn: string, endsOn: string | null) => ({
    ownerId: 'pupil',
    linkedId,
    startsOn,
    endsOn,
  })

  test('follow each situation of the period', ({ assert }) => {
    const links = [
      link('option', '2026-09-01', null),
      link('a', '2026-09-01', '2026-11-15'),
      link('b', '2026-11-16', null),
      link('former', '2025-09-01', '2026-06-30'),
    ]
    assert.sameDeepMembers(listSituations(links, period), [
      ['a', 'option'],
      ['b', 'option'],
    ])
  })

  test('keep two classes apart for a pupil who changed', ({ assert }) => {
    const lesson = (id: string, groupId: string) => ({
      id,
      courseId: id,
      groupIds: [groupId],
      roomIds: [],
      teacherIds: null,
    })
    const enrolments = [link('a', '2026-09-01', '2026-11-15'), link('b', '2026-11-16', null)]
    const lessons = [lesson('one', 'a'), lesson('two', 'b')]
    const actors = listActors(period, lessons, { enrolments, teachings: [] })
    assert.sameDeepMembers(
      actors.map(({ lessonIds }) => lessonIds),
      [['one'], ['two']]
    )
  })

  test('count a teacher only for the lessons that they give', ({ assert }) => {
    const lesson = (id: string, teacherIds: string[] | null) => ({
      id,
      courseId: 'course',
      groupIds: [],
      roomIds: [],
      teacherIds,
    })
    const teachings = [{ ownerId: 't', linkedId: 'course', startsOn: '2026-09-01', endsOn: null }]
    const lessons = [lesson('all', null), lesson('mine', ['t']), lesson('other', ['u'])]
    const actors = listActors(period, lessons, { enrolments: [], teachings })
    assert.deepEqual(actors, [{ kind: 'teacher', ids: ['t'], lessonIds: ['all', 'mine'] }])
  })
})
