import { test } from '@japa/runner'
import { readClock, readWeekday, readWeeks } from '#services/import/values'
import { person, planLines, schoolState, summarize } from '#tests/helpers/import_state'

type State = Parameters<typeof schoolState>[0]

const LINE = { subject: 'Anglais', place: '2de A', weekday: 'Lundi', start: '8h' }
const COURSE = {
  id: 'course',
  subjectId: 'english',
  groupIds: ['a'],
  weeklyMinutes: null,
  teacherIds: ['helene'],
}

const plan = (
  lessons: Record<string, string>[],
  state: State = { courses: [COURSE] },
  decisions: [string, string][] = []
) => planLines({ lessons }, schoolState(state), new Map(decisions)).items

const see = (...given: Parameters<typeof plan>) => summarize(plan(...given))

const placed = (...given: Parameters<typeof plan>) =>
  plan(...given).filter(({ subject, action }) => subject === 'lesson' && action === 'add')

const refusals = (...given: Parameters<typeof plan>) =>
  plan(...given).flatMap(({ action, reason }) => (action === 'error' ? [reason] : []))

test.group('Import | hours and weeks of a file', () => {
  test('are read however they are written', ({ assert }) => {
    assert.deepEqual(['Lundi', 'MAR', 'mer.', 'dimanche', '1', 'Lune', ''].map(readWeekday), [
      1,
      2,
      3,
      7,
      null,
      null,
      null,
    ])
    const hours = ['8h', '8h05', '08:05', '08:05:00', '8 h 05', '13H30', '25h', '8h75', 'midi']
    assert.deepEqual(hours.map(readClock), [480, 485, 485, 485, 485, 810, null, null, null])
    const weeks = ['', 'Toutes', 'A et B', 'A', 'semaine B', 'Q1', 'Q2', 'paire']
    assert.deepEqual(weeks.map(readWeeks), ['all', 'all', 'all', 'a', 'b', 'a', 'b', null])
  })
})

test.group('Import planner | lessons', () => {
  test('go to a new draft', ({ assert }) => {
    const items = plan([{ ...LINE, teacher: 'Faure Hélène', length: '2', rooms: 'b201' }])
    assert.deepEqual(summarize(items), [
      'add timetable Emploi du temps importé',
      'add lesson Anglais, 2de A',
    ])
    assert.deepEqual(items[1].values, {
      courseRef: 'course',
      weeks: 'all',
      weekday: 1,
      startMinute: 480,
      endMinute: 595,
      slotCount: 2,
      countedMinutes: 120,
      hasOwnTeachers: false,
      teachers: [{ ref: 'helene', name: 'Hélène Faure' }],
      rooms: [{ ref: 'b201', name: 'B201' }],
    })
  })

  test('are never compared with the former ones: the draft is always new', ({ assert }) => {
    assert.isEmpty(planLines({ lessons: [LINE] }, schoolState({ courses: [COURSE] })).memory.values)
    assert.deepEqual(see([]), [])
  })

  test('take the length of the file, counted or on the clock', ({ assert }) => {
    const lengths = ['', '1h', '55min', '2h', '1h55']
    const found = lengths.map((length) => placed([{ ...LINE, length }])[0].values.slotCount)
    assert.deepEqual(found, [1, 1, 1, 2, 2])
  })

  test('must follow the hours of the school', ({ assert }) => {
    const lines = [
      { ...LINE, weekday: 'Lune' },
      { ...LINE, weekday: 'Mardi' },
      { ...LINE, start: 'midi' },
      { ...LINE, start: '8h10' },
      { ...LINE, length: 'longue' },
      { ...LINE, length: '3h' },
      { ...LINE, weeks: 'paire' },
    ]
    assert.deepEqual(refusals(lines), [
      'WEEKDAY_UNREADABLE',
      'HOUR_OFF_GRID',
      'HOUR_UNREADABLE',
      'HOUR_OFF_GRID',
      'HOURS_UNREADABLE',
      'LENGTH_OFF_GRID',
      'WEEKS_UNREADABLE',
    ])
    assert.isEmpty(placed(lines))
    assert.deepEqual(refusals([LINE], { courses: [COURSE], slots: [] }), ['NO_HOURS'])
  })

  test('use weeks A and B only when the school does', ({ assert }) => {
    const line = { ...LINE, weeks: 'A' }
    assert.equal(placed([line])[0].values.weeks, 'a')
    assert.deepEqual(refusals([line], { courses: [COURSE], usesWeeks: false }), ['WEEKS_NOT_USED'])
  })

  test('need the right to build', ({ assert }) => {
    assert.deepEqual(refusals([LINE], { courses: [COURSE], canBuild: false }), ['TIMETABLE_CLOSED'])
  })

  test('are one when several lines tell the same hour', ({ assert }) => {
    const people = [
      person('helene', 'Hélène', 'Faure', { isTeacher: true }),
      person('paul', 'Paul', 'Blanc', { isTeacher: true }),
    ]
    const courses = [{ ...COURSE, teacherIds: ['helene', 'paul'] }]
    const lines = [
      { ...LINE, teacher: 'Hélène Faure', rooms: 'B201' },
      { ...LINE, teacher: 'Paul Blanc', rooms: 'B201' },
      { ...LINE, start: '9h', teacher: 'Paul Blanc' },
    ]
    const [both, alone] = placed(lines, { people, courses })
    assert.deepEqual(
      both.values.teachers?.map(({ ref }) => ref),
      ['helene', 'paul']
    )
    assert.isFalse(both.values.hasOwnTeachers)
    assert.lengthOf(both.values.rooms ?? [], 1)
    assert.deepEqual(
      alone.values.teachers?.map(({ ref }) => ref),
      ['paul']
    )
    assert.isTrue(alone.values.hasOwnTeachers)
  })

  test('propose the course that is missing', ({ assert }) => {
    const lines = [
      { ...LINE, teacher: 'Hélène Faure' },
      { ...LINE, start: '9h' },
    ]
    const items = plan(lines, {})
    assert.deepEqual(summarize(items), [
      'add course Anglais, 2de A',
      'add timetable Emploi du temps importé',
      'add lesson Anglais, 2de A',
      'add lesson Anglais, 2de A',
    ])
    assert.equal(items[2].values.courseRef, items[0].ref)
    assert.isFalse(items[2].values.hasOwnTeachers)
  })

  test('share the courses that another file brings', ({ assert }) => {
    const courses = [{ subject: 'Anglais', place: '2de A', hours: '3' }]
    const items = planLines({ courses, lessons: [LINE] }).items
    const added = items.filter(({ subject }) => subject === 'course')
    assert.lengthOf(added, 1)
    assert.equal(added[0].values.weeklyMinutes, 180)
  })

  test('show a teacher who joins a course', ({ assert }) => {
    const courses = [{ ...COURSE, teacherIds: [] }]
    assert.include(
      see([{ ...LINE, teacher: 'Hélène Faure' }], { courses }),
      'change course Anglais, 2de A'
    )
  })

  test('follow the rules of the courses', ({ assert }) => {
    const line = { ...LINE, teacher: 'Hélène Faure' }
    assert.deepEqual(refusals([{ ...LINE, place: '3e' }]), ['PLACE_UNKNOWN'])
    assert.deepEqual(refusals([{ ...LINE, subject: '' }]), ['SUBJECT_MISSING'])
    assert.deepEqual(refusals([line], { relatives: new Set(['helene']) }), ['OWN_FAMILY'])
    assert.deepEqual(refusals([line], { isLent: true, authorId: 'helene' }), ['OWN_COURSE'])
  })
})

test.group('Import planner | names of a timetable', () => {
  const KEY = 'doubt:teacher-name:faure m'

  test('ask once about a teacher who is not found', ({ assert }) => {
    const line = { ...LINE, teacher: 'M. FAURE' }
    const lines = [line, { ...line, start: '9h' }]
    const items = plan(lines)
    assert.deepEqual(summarize(items), [
      'doubt lesson M. FAURE TEACHER_UNKNOWN',
      'held lesson Anglais, 2de A TEACHER_IN_DOUBT',
      'held lesson Anglais, 2de A TEACHER_IN_DOUBT',
    ])
    assert.equal(items[0].key, KEY)
    assert.deepEqual(items[0].values, {
      choices: [{ ref: 'helene', name: 'Hélène Faure' }],
      choice: null,
      canCreate: false,
    })
  })

  test('follow the answer', ({ assert }) => {
    const lines = [{ ...LINE, teacher: 'M. FAURE' }]
    const state = { courses: [COURSE] }
    const [chosen] = placed(lines, state, [[KEY, 'helene']])
    assert.deepEqual(chosen.values.teachers, [{ ref: 'helene', name: 'Hélène Faure' }])
    const [without] = placed(lines, state, [[KEY, 'skip']])
    assert.isEmpty(without.values.teachers)
    assert.isTrue(without.values.hasOwnTeachers)
    for (const wrong of ['new', 'claire']) assert.isEmpty(placed(lines, state, [[KEY, wrong]]))
  })

  test('ask which of two teachers of the same name', ({ assert }) => {
    const people = ['one', 'two'].map((ref) => person(ref, 'Hélène', 'Faure', { isTeacher: true }))
    const [doubt] = plan([{ ...LINE, teacher: 'Hélène Faure' }], { people })
    assert.equal(doubt.reason, 'TEACHER_AMBIGUOUS')
    assert.lengthOf(doubt.values.choices ?? [], 2)
  })

  test('never create a room in silence', ({ assert }) => {
    const lines = [{ ...LINE, rooms: 'B 201' }]
    const state = { courses: [COURSE] }
    const key = 'doubt:room-name:b 201'
    const [doubt, held] = plan(lines, state)
    assert.deepEqual([doubt.key, doubt.reason, held.reason], [key, 'ROOM_UNKNOWN', 'ROOM_IN_DOUBT'])
    assert.deepEqual(doubt.values, {
      choices: [{ ref: 'b201', name: 'B201' }],
      choice: null,
      canCreate: true,
    })
    assert.equal(placed(lines, state, [[key, 'b201']])[0].values.rooms?.[0].ref, 'b201')
    assert.isEmpty(placed(lines, state, [[key, 'skip']])[0].values.rooms)
    const created = plan(lines, state, [[key, 'new']])
    assert.include(summarize(created), 'add room B 201')
    const room = created.find(({ subject }) => subject === 'room')
    const lesson = created.find(({ subject, action }) => subject === 'lesson' && action === 'add')
    assert.equal(lesson?.values.rooms?.[0].ref, room?.ref)
  })

  test('create a room only when its site is known', ({ assert }) => {
    const sites = [
      { id: 'site', name: 'Site principal' },
      { id: 'annex', name: 'Annexe' },
    ]
    const state = { courses: [COURSE], sites }
    const [doubt] = plan([{ ...LINE, rooms: 'C1' }], state)
    assert.isFalse(doubt.values.canCreate)
    assert.isEmpty(placed([{ ...LINE, rooms: 'C1' }], state, [['doubt:room-name:c1', 'new']]))
    const twice = ['site', 'annex'].map((siteId) => ({
      id: `${siteId}-c1`,
      siteId,
      name: 'C1',
      capacity: null,
      typeIds: [],
    }))
    const [which] = plan([{ ...LINE, rooms: 'C1' }], { ...state, rooms: twice })
    assert.equal(which.reason, 'ROOM_AMBIGUOUS')
    assert.deepEqual(
      which.values.choices?.map(({ name }) => name),
      ['C1 (Site principal)', 'C1 (Annexe)']
    )
  })

  test('find the rooms and the teachers of the other files', ({ assert }) => {
    const { items } = planLines(
      {
        rooms: [{ name: 'C9' }],
        teachers: [{ lastName: 'Vidal', firstName: 'Inès', subjects: 'Anglais' }],
        lessons: [{ ...LINE, teacher: 'Vidal Inès', rooms: 'C9' }],
      },
      schoolState({ courses: [COURSE] })
    )
    const lesson = items.find(({ subject }) => subject === 'lesson')
    const refOf = (wanted: string) => items.find(({ subject }) => subject === wanted)?.ref
    assert.equal(lesson?.values.rooms?.[0].ref, refOf('room'))
    assert.equal(lesson?.values.teachers?.[0].ref, refOf('teacher'))
  })

  test('hide a staff number', ({ assert }) => {
    const items = plan([{ ...LINE, teacher: '12A3456789BCD' }])
    assert.notInclude(JSON.stringify(items), '12A3456789')
  })
})
