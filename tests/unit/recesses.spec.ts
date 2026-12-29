import { test } from '@japa/runner'
import DayGrid from '#services/day_grid'
import { withoutUnknown } from '#services/solver/known_by_solver'
import DraftProblem from '#services/solver/draft_problem'
import { PREFERENCES, type PreferenceLevels, weigh } from '#services/solver/preferences'
import WeekBoard from '#services/week_board/board'
import type { BoardLesson } from '#services/week_board/types'
import { BOARD_SLOTS, boardData, boardLesson, placeAt } from '#tests/helpers/boards'

/**
 * The recess comes after the second slot of each day
 */
const slots = BOARD_SLOTS.map((slot) => ({ ...slot, hasRecessAfter: slot.startMinute === 540 }))
const DOUBLE = { slotCount: 2 }
const CROSSING = placeAt(1, 1, 3, 2)

const dataOf = (lessons: BoardLesson[], protectsRecess = true) =>
  boardData({ slots, lessons, rules: { protectsRecess } })

const codesOf = (lesson: BoardLesson, protectsRecess = true) =>
  new WeekBoard(dataOf([lesson], protectsRecess)).check().map(({ code, level }) => [code, level])

const build = (lesson: BoardLesson, protectsRecess = true) =>
  new DraftProblem({
    day: '2027-09-01',
    data: dataOf([lesson], protectsRecess),
    people: [{ id: lesson.id, courseId: 'c', groupIds: ['6A'], roomIds: [], teacherIds: null }],
    enrolments: [],
    teachings: [],
    rooms: [],
    groups: [{ id: '6A', plannedSize: 20 }],
  }).build()

const recessesOf = ({ problem }: ReturnType<typeof build>) =>
  problem.days[0].slots.map(({ recessAfter }) => recessAfter ?? false)

test.group('Weights of the preferences', () => {
  test('an hour without a lesson costs the same once the hours are cut', ({ assert }) => {
    const levels = Object.fromEntries(PREFERENCES.map((code) => [code, 2])) as PreferenceLevels
    const advised = [
      { code: 'profile_gaps', weight: 1 },
      { code: 'course_spread', weight: 10 },
    ]
    assert.deepEqual(weigh(levels, advised), { profile_gaps: 1, course_spread: 10 })
    assert.deepEqual(weigh(levels, advised, 2), { profile_gaps: 1, course_spread: 20 })
    const ignored = { ...levels, courseSpread: 0 }
    assert.equal(weigh(ignored, advised, 4).course_spread, 0)
  })
})

test.group('Recesses', () => {
  test('only a lesson of several slots crosses one', ({ assert }) => {
    const grid = new DayGrid(slots)
    assert.isTrue(grid.crossesRecess(CROSSING))
    assert.isFalse(grid.crossesRecess(placeAt(1, 0, 3, 2)))
    assert.isFalse(grid.crossesRecess(placeAt(1, 1)))
  })

  test('are a rule of the building grid once the school protects them', ({ assert }) => {
    const lesson = boardLesson('l', CROSSING, DOUBLE)
    assert.deepEqual(codesOf(lesson), [['recess', 'required']])
    assert.isEmpty(codesOf(lesson, false))
    assert.isEmpty(codesOf({ ...lesson, canCrossRecess: true }))
  })

  test('leave with the draft only when they are protected', ({ assert }) => {
    const lesson = boardLesson('l', null, DOUBLE)
    assert.deepEqual(recessesOf(build(lesson)), [false, true, false, false, false, false])
    assert.notInclude(JSON.stringify(build(lesson, false).problem), 'ecess')
  })

  test('an hour cut in two tells the solver where nothing starts', ({ assert }) => {
    const cut = slots.map((slot, index) => ({
      ...slot,
      hasRecessAfter: false,
      continuesHour: index % 2 === 1,
      starts: index % 2 === 1 ? ('uneven' as const) : ('all' as const),
    }))
    const lessons = [
      boardLesson('l', null, DOUBLE),
      boardLesson('long', null, { slotCount: 3, countedMinutes: 90 }),
    ]
    const data = boardData({ slots: cut, lessons })
    const people = lessons.map(({ id }) => ({
      id,
      courseId: 'c',
      groupIds: ['6A'],
      roomIds: [],
      teacherIds: null,
    }))
    const others = { enrolments: [], teachings: [], rooms: [] }
    const groups = [{ id: '6A', plannedSize: 20 }]
    const built = new DraftProblem({ day: '2027-09-01', data, people, groups, ...others }).build()
    const startsOf = ({ problem }: Pick<typeof built, 'problem'>) =>
      problem.days[0].slots.map(({ noStart }) => noStart ?? false)
    const freeOf = ({ problem }: Pick<typeof built, 'problem'>) =>
      problem.sessions.filter(({ startsAnywhere }) => startsAnywhere).map((one) => one.slotCount)
    assert.equal(built.stepsPerHour, 2)
    assert.deepEqual(freeOf(built), [3])
    assert.deepEqual(startsOf(built), [false, true, false, true, false, true])
    const known = withoutUnknown(built, { rules: ['crosses_recess', 'forbidden_start'] })
    assert.deepEqual(startsOf(known), startsOf(built))
    const old = withoutUnknown(built, { rules: ['crosses_recess'] })
    assert.notInclude(startsOf(old), true)
    assert.isEmpty(freeOf(old))
    assert.deepInclude(old.leftOut, { code: 'start', count: 1 })
  })

  test('do not stop a lesson that has the right to cross, or is locked across', ({ assert }) => {
    const mayCross = (values: Partial<BoardLesson>, place = CROSSING) =>
      build(boardLesson('l', place, { ...DOUBLE, ...values })).problem.sessions[0].mayCrossRecess
    assert.isTrue(mayCross({ canCrossRecess: true }))
    assert.isTrue(mayCross({ isLocked: true }))
    assert.isUndefined(mayCross({}))
    assert.isUndefined(mayCross({ isLocked: true }, placeAt(1, 0, 3, 2)))
  })

  test('are left out for a solver that does not know them', ({ assert }) => {
    const built = build(boardLesson('l', null, { ...DOUBLE, canCrossRecess: true }))
    const old = withoutUnknown(built, { rules: ['teacher_conflict'] })
    assert.notInclude(JSON.stringify(old.problem), 'ecess')
    assert.deepEqual(old.leftOut.at(-1), { code: 'recess', count: 1 })
    assert.deepEqual(withoutUnknown(built, { rules: ['crosses_recess'] }), built)
    const open = build(boardLesson('l', null, DOUBLE), false)
    assert.deepEqual(withoutUnknown(open, { rules: [] }), open)
  })
})
