import { test } from '@japa/runner'
import { findClashes } from '#services/occurrences/clashes'
import {
  type Calendar,
  listPlanned,
  type PlannedOccurrence,
  planOccurrences,
  type StoredOccurrence,
  type TypicalLesson,
  type Version,
} from '#services/occurrences/plan'

const NOW = { day: '2026-09-07', minute: 600 }

const lesson = (values: Partial<TypicalLesson> = {}): TypicalLesson => ({
  id: 'lesson',
  originId: 'origin',
  timetableId: 'timetable',
  courseId: 'course',
  isRoomPending: false,
  subjectId: 'maths',
  countedMinutes: 60,
  weekday: 1,
  startMinute: 480,
  endMinute: 535,
  week: null,
  groupIds: ['class'],
  roomIds: ['room'],
  teachersOn: () => ['teacher'],
  ...values,
})

const version = (...lessons: TypicalLesson[]): Version => ({
  startsOn: '2026-09-01',
  endsOn: '2026-09-30',
  lessons,
})

const OPEN: Calendar = { closures: [], letters: new Map() }

const list = (versions: Version[], calendar = OPEN) => listPlanned(versions, calendar, '2026-09-01')

const daysOf = (rows: PlannedOccurrence[]) => rows.map(({ plannedOn }) => plannedOn)

const store = (rows: PlannedOccurrence[]): StoredOccurrence[] =>
  rows.map((row) => ({ ...row, version: 1, id: `stored ${row.originId} ${row.plannedOn}` }))

test.group('Occurrences | days', () => {
  test('follow the weekday, the closed days and the weeks', ({ assert }) => {
    const calendar: Calendar = {
      closures: [{ startsOn: '2026-09-14', endsOn: '2026-09-15' }],
      letters: new Map([
        ['2026-09-07', 'a'],
        ['2026-09-21', 'b'],
        ['2026-09-28', 'a'],
      ]),
    }
    assert.deepEqual(daysOf(list([version(lesson())], calendar)), [
      '2026-09-07',
      '2026-09-21',
      '2026-09-28',
    ])
    assert.deepEqual(daysOf(list([version(lesson({ week: 'a' }))], calendar)), [
      '2026-09-07',
      '2026-09-28',
    ])
  })

  test('take the teachers of each day', ({ assert }) => {
    const teachersOn = (day: string) => [day < '2026-09-15' ? 'first' : 'second']
    const rows = list([version(lesson({ teachersOn }))])
    assert.deepEqual(
      rows.map(({ teacherIds }) => teacherIds[0]),
      ['first', 'first', 'second', 'second']
    )
  })
})

test.group('Occurrences | plan', () => {
  test('creates nothing in the past, and nothing twice', ({ assert }) => {
    const planned = list([version(lesson())])
    const first = planOccurrences(planned, [], NOW)
    assert.deepEqual(daysOf(first.created), ['2026-09-14', '2026-09-21', '2026-09-28'])
    const early = planOccurrences(planned, [], { ...NOW, minute: 479 })
    assert.lengthOf(early.created, 4)
    const again = planOccurrences(planned, store(planned), NOW)
    assert.deepEqual([again.created, again.updated, again.removed, again.lost], [[], [], [], []])
  })

  test('leaves what has begun, and keeps the identifier of the others', ({ assert }) => {
    const stored = store(list([version(lesson())]))
    const later = lesson({ id: 'copy', timetableId: 'next', startMinute: 810, endMinute: 865 })
    const { created, updated, removed } = planOccurrences(list([version(later)]), stored, NOW)
    assert.isEmpty(created)
    assert.isEmpty(removed)
    assert.deepEqual(daysOf(updated), ['2026-09-14', '2026-09-21', '2026-09-28'])
    assert.containsSubset(updated[0], { id: stored[1].id, lessonId: 'copy', startMinute: 810 })
    const gone = planOccurrences([], stored, NOW)
    assert.lengthOf(gone.removed, 3)
  })

  test('keeps a change made by hand while the lesson stays at its time', ({ assert }) => {
    const planned = list([version(lesson())])
    const stored = store(planned)
    stored[1] = { ...stored[1], hasOwnTeachers: true, teacherIds: ['substitute'] }
    const next = lesson({ id: 'copy', roomIds: ['other'], teachersOn: () => ['new'] })
    const { updated, lost } = planOccurrences(list([version(next)]), stored, NOW)
    assert.isEmpty(lost)
    assert.containsSubset(updated[0], { teacherIds: ['substitute'], roomIds: ['other'] })
    assert.deepEqual(updated[1].teacherIds, ['new'])
  })

  test('lists a change whose lesson moved or disappeared', ({ assert }) => {
    const stored = store(list([version(lesson())])).slice(1, 2)
    stored[0].isCancelled = true
    const later = lesson({ startMinute: 810, endMinute: 865 })
    const moved = planOccurrences(list([version(later)]), stored, NOW)
    assert.lengthOf(moved.lost, 1)
    assert.containsSubset(moved.updated[0], { isCancelled: false, startMinute: 810 })
    const gone = planOccurrences([], stored, NOW)
    assert.lengthOf(gone.lost, 1)
    assert.isEmpty(gone.removed)
  })

  test('follows a lesson moved from the past to a day to come', ({ assert }) => {
    const planned = list([version(lesson())])
    const [first] = store(planned)
    const moved = { ...first, isMoved: true, heldOn: '2026-09-09' }
    const { created, updated, lost } = planOccurrences(planned, [moved], NOW)
    assert.isEmpty([...updated, ...lost])
    assert.lengthOf(created, 3)
    const early = { ...store(planned)[2], isMoved: true, heldOn: '2026-09-03' }
    const done = planOccurrences(planned, [early], NOW)
    assert.notInclude(daysOf(done.created), early.plannedOn)
  })
})

test.group('Occurrences | clashes', () => {
  test('need the same time, and somebody or a room in common', ({ assert }) => {
    const [one] = list([version(lesson())])
    const never = () => false
    const free = { ...one, teacherIds: ['u'], roomIds: ['r'], groupIds: ['g'] }
    assert.deepEqual(findClashes(one, free, never), [])
    assert.deepEqual(
      findClashes(one, free, () => true),
      ['pupils_busy']
    )
    assert.deepEqual(findClashes(one, one, never), ['teacher_busy', 'room_busy'])
    assert.deepEqual(findClashes(one, { ...one, isCancelled: true }, never), [])
    assert.deepEqual(findClashes(one, { ...one, startMinute: 535, endMinute: 590 }, never), [])
  })
})
