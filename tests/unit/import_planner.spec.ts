import { test } from '@japa/runner'
import { planImport } from '#services/import/planner'
import {
  type Lines,
  person,
  planLines,
  pupil,
  schoolState,
  summarize,
} from '#tests/helpers/import_state'

const LEA = { lastName: 'MARTIN', firstName: 'Lea', birthDate: '04/05/2011' }
const EMILE = {
  lastName: 'Colin',
  firstName: 'Émile',
  birthDate: '27/01/2011',
  className: '2de A',
}
const OF_LEA = { pupilLastName: 'Martin', pupilFirstName: 'Léa', pupilBirthDate: '2011-05-04' }
const CLAIRE = { lastName: 'Martin', firstName: 'Claire', ...OF_LEA }

type State = Parameters<typeof schoolState>[0]

const see = (lines: Lines, state: State = {}, decisions: [string, string][] = []) =>
  summarize(planLines(lines, schoolState(state), new Map(decisions)).items)

test.group('Import planner | pupils', () => {
  test('changes nothing for those who are already right', ({ assert }) => {
    assert.deepEqual(see({ pupils: [{ ...LEA, className: '2DE A' }] }), [])
  })

  test('adds a pupil with their class and groups', ({ assert }) => {
    const line = { ...EMILE, className: '2de B', groupNames: 'Latin', email: 'e@example.org' }
    const { items } = planLines({ pupils: [{ ...LEA }, line] })
    assert.deepEqual(summarize(items), ['add pupil Émile Colin'])
    assert.deepEqual(items[0].values, {
      person: {
        lastName: 'Colin',
        firstName: 'Émile',
        usageName: null,
        birthDate: '2011-01-27',
        contactEmail: 'e@example.org',
        phone: null,
        postalAddress: null,
        nationalNumber: null,
        birthPlace: null,
        staffNumber: null,
      },
      classRef: 'b',
      className: '2de B',
      groups: [{ ref: 'latin', name: 'Latin' }],
    })
  })

  test('moves a pupil to the class of the file', ({ assert }) => {
    const { items } = planLines({ pupils: [{ ...LEA, className: '2de B' }] })
    assert.deepEqual(summarize(items), ['conflict pupil Léa Martin className'])
    const imported = planLines({ pupils: [{ ...LEA, className: '2de A' }] }).memory.values
    const memory = new Map(imported.map(({ ref, field, digest }) => [`${ref} ${field}`, digest]))
    const next = planLines(
      { pupils: [{ ...LEA, className: '2de B' }] },
      schoolState({ imported: memory })
    )
    assert.deepEqual(summarize(next.items), ['change pupil Léa Martin'])
    assert.deepEqual(next.items[0].values.changes, [
      { field: 'className', from: '2de A', to: '2de B', ref: 'b' },
    ])
  })

  test('never merges two people without asking', ({ assert }) => {
    const other = { ...LEA, birthDate: '09/09/2010', className: '2de A' }
    const known = { ...LEA }
    const key = 'doubt:pupil:file:3'
    const lines = { pupils: [known, other] }
    assert.deepEqual(see(lines), ['doubt pupil Lea MARTIN NAMESAKE'])
    assert.deepEqual(see(lines, {}, [[key, 'new']]), [
      'doubt pupil Lea MARTIN NAMESAKE',
      'add pupil Lea MARTIN',
    ])
    assert.deepEqual(see(lines, {}, [[key, 'skip']]), ['doubt pupil Lea MARTIN NAMESAKE'])
    const choices = (choice: string) =>
      planLines(lines, schoolState(), new Map([[key, choice]])).items[0].values.choice
    assert.deepEqual(['new', 'skip', 'claire', 'lea'].map(choices), ['new', 'skip', null, 'lea'])
    assert.deepEqual(see(lines, {}, [[key, 'claire']]), ['doubt pupil Lea MARTIN NAMESAKE'])
    assert.deepEqual(see({ pupils: [other] }, {}, [['doubt:pupil:file:2', 'lea']]), [
      'doubt pupil Lea MARTIN NAMESAKE',
      'conflict pupil Léa Martin birthDate',
    ])
  })

  test('asks when a number belongs to somebody else', ({ assert }) => {
    const lea = { ...pupil('lea', 'Léa', 'Martin', '2011-05-04'), numbers: { pupil: '12' } }
    const lines = { pupils: [{ ...EMILE, origin: '12' }] }
    assert.include(see(lines, { people: [lea] }), 'doubt pupil Émile Colin NUMBER_REUSED')
    const married = { pupils: [{ ...LEA, lastName: 'Durand', origin: '12' }] }
    assert.deepEqual(see(married, { people: [lea] }), ['conflict pupil Léa Martin lastName'])
  })

  test('asks about a shortened first name born the same day', ({ assert }) => {
    const people = [pupil('jp', 'Jean-Paul', 'Rey', '2011-02-03')]
    const lines = { pupils: [{ lastName: 'Rey', firstName: 'Jean', birthDate: '03/02/2011' }] }
    assert.include(see(lines, { people, enrolments: [] }), 'doubt pupil Jean Rey CLOSE_NAME')
    const twin = {
      pupils: [{ lastName: 'Rey', firstName: 'Lou', birthDate: '03/02/2011', className: '2de A' }],
    }
    assert.deepEqual(see(twin, { people, enrolments: [] }), ['add pupil Lou Rey'])
  })

  test('shows both values when the school has changed one', ({ assert }) => {
    const lea = { ...pupil('lea', 'Léa', 'Martin', '2011-05-04'), phone: '01 99 00 00 01' }
    const lines = { pupils: [{ ...LEA, phone: '01 99 00 00 02' }] }
    assert.deepEqual(see(lines, { people: [lea] }), ['conflict pupil Léa Martin phone'])
    const chosen = see(lines, { people: [lea] }, [['conflict:lea:phone', 'file']])
    assert.deepEqual(chosen, ['conflict pupil Léa Martin phone', 'change pupil Léa Martin'])
    assert.deepEqual(
      see({ pupils: [{ ...LEA, phone: '+33 1 99 00 00 01' }] }, { people: [lea] }),
      []
    )
    assert.deepEqual(see({ pupils: [{ ...LEA, phone: '' }] }, { people: [lea] }), [])
  })

  test('does not ask twice about the same value', ({ assert }) => {
    const lea = { ...pupil('lea', 'Léa', 'Martin', '2011-05-04'), phone: '01 99 00 00 01' }
    const lines = { pupils: [{ ...LEA, phone: '01 99 00 00 02' }] }
    const { memory } = planLines(lines, schoolState({ people: [lea] }))
    const imported = new Map(
      memory.values.map(({ ref, field, digest }) => [`${ref} ${field}`, digest])
    )
    assert.deepEqual(see(lines, { people: [lea], imported }), [])
  })

  test('leaves confidential contact details alone', ({ assert }) => {
    const lea = {
      ...pupil('lea', 'Léa', 'Martin', '2011-05-04'),
      isContactConfidential: true,
      postalAddress: '1 rue Cachée',
    }
    const { items } = planLines(
      { pupils: [{ ...LEA, address: '3 rue Haute' }] },
      schoolState({ people: [lea] })
    )
    assert.deepEqual(summarize(items), ['note pupil Léa Martin CONFIDENTIAL'])
    assert.notInclude(JSON.stringify(items), 'Cachée')
  })

  test('lists the lines it cannot read, with the reason', ({ assert }) => {
    const { items } = planLines({
      pupils: [
        { ...LEA },
        { ...EMILE, birthDate: '' },
        { ...EMILE, birthDate: '31/02/2011' },
        { ...EMILE, className: '2nde H' },
        { ...EMILE, groupNames: 'Grec' },
        { ...EMILE, email: 'colin' },
        { ...EMILE, firstName: '' },
        { ...LEA },
      ],
    })
    assert.deepEqual(
      items.map(({ action, reason, line }) => [action, reason, line]),
      [
        ['error', 'BIRTH_DATE_MISSING', 3],
        ['error', 'BIRTH_DATE_UNREADABLE', 4],
        ['error', 'CLASS_UNKNOWN', 5],
        ['error', 'GROUP_UNKNOWN', 6],
        ['error', 'EMAIL_WRONG', 7],
        ['error', 'NAME_MISSING', 8],
        ['error', 'DUPLICATE', 9],
      ]
    )
  })

  test('tells who is missing from the file, and removes nobody', ({ assert }) => {
    const { items } = planLines({ pupils: [{ ...EMILE }] })
    assert.deepEqual(summarize(items), ['add pupil Émile Colin', 'absent pupil Léa Martin'])
    assert.isNull(items[1].values.until)
    assert.deepEqual(see({ pupils: [{ ...LEA, className: '2nde H' }] }), [
      'error pupil Lea MARTIN CLASS_UNKNOWN',
    ])
    assert.deepEqual(see({ teachers: [] }), [])
  })

  test('refuses pupils that a borrower would keep', ({ assert }) => {
    const lines = { pupils: [{ ...LEA }, { ...EMILE, className: '2de B' }] }
    assert.deepEqual(see(lines, { isLent: true, closedGroupIds: new Set(['b']) }), [
      'error pupil Émile Colin GROUP_CLOSED',
    ])
    const own = { isLent: true, closedLevelIds: new Set(['seconde']) }
    const groups = [{ name: '2de Z', groupKind: 'Classe', level: 'Seconde' }]
    const added = { groups, pupils: [{ ...LEA }, { ...EMILE, className: '2de Z' }] }
    assert.deepEqual(see(added, own), ['add group 2de Z', 'error pupil Émile Colin GROUP_CLOSED'])
  })

  test('does not let a borrower change what a class shows', ({ assert }) => {
    const groups = [
      { id: 'a', kind: 'class' as const, name: '2de A', levelId: null, isWaiting: false },
    ]
    const lines = { groups: [{ name: '2de A', groupKind: 'Classe', level: 'Seconde' }] }
    assert.deepEqual(see(lines, { groups }), ['change group 2de A'])
    assert.deepEqual(see(lines, { groups, isLent: true }), ['error group 2de A LEVEL_CLOSED'])
  })

  test('does not let a borrower turn a parent into a teacher', ({ assert }) => {
    const lines: Lines = {
      teachers: [{ lastName: 'Martin', firstName: 'Claire' }],
      courses: [{ subject: 'Anglais', place: '2de B', teacher: 'Claire Martin' }],
    }
    const decisions: [string, string][] = [['doubt:teacher:file:2', 'claire']]
    assert.include(see(lines, {}, decisions), 'add course Anglais, 2de B')
    assert.include(
      see(lines, { isLent: true }, decisions),
      'error course Anglais, 2de B TEACHER_REFUSED'
    )
  })
})

test.group('Import planner | guardians', () => {
  test('waits for a choice before any access', ({ assert }) => {
    const line = { lastName: 'Martin', firstName: 'Marc', ...OF_LEA }
    const { items } = planLines({ guardians: [{ ...line, access: 'Accès complet' }] })
    assert.deepEqual(summarize(items), ['add guardian Marc Martin', 'add link Marc Martin'])
    assert.containsSubset(items[1].values, { proposed: 'full', access: null, pupilRef: 'lea' })
    const decided = planLines({ guardians: [line] }, undefined, new Map([[items[1].key, 'follow']]))
    assert.containsSubset(decided.items[1].values, { proposed: null, access: 'follow' })
  })

  test('never raises an access', ({ assert }) => {
    const lines = { guardians: [{ ...CLAIRE, access: 'Accès complet' }] }
    assert.deepEqual(see(lines), ['note link Claire Martin ACCESS_KEPT'])
    const link = { pupilId: 'lea', guardianId: 'claire', access: 'full', isEnded: true } as const
    assert.deepEqual(see(lines, { guardianships: [link] }), ['note link Claire Martin ACCESS_KEPT'])
    assert.deepEqual(see({ guardians: [{ ...CLAIRE, access: 'Aucun accès' }] }), [])
  })

  test('asks before a known parent receives another child', ({ assert }) => {
    const lines = {
      pupils: [{ ...LEA }, { ...EMILE }],
      guardians: [
        {
          lastName: 'Martin',
          firstName: 'Claire',
          pupilLastName: 'Colin',
          pupilFirstName: 'Émile',
          pupilBirthDate: '27/01/2011',
        },
      ],
    }
    assert.deepEqual(see(lines), ['add pupil Émile Colin', 'doubt guardian Claire Martin NAMESAKE'])
    assert.deepEqual(see(lines, {}, [['doubt:guardian:file:2', 'claire']]), [
      'add pupil Émile Colin',
      'doubt guardian Claire Martin NAMESAKE',
      'add link Claire Martin',
    ])
  })

  test('counts once a new parent of two children', ({ assert }) => {
    const parent = { lastName: 'Colin', firstName: 'Sylvie', phone: '01 99 00 00 03' }
    const lines = {
      pupils: [{ ...LEA }, { ...EMILE, origin: '7' }],
      guardians: [
        { ...parent, ...OF_LEA },
        { ...parent, phone: '0199000003', pupilOrigin: '7' },
      ],
    }
    assert.deepEqual(see(lines), [
      'add pupil Émile Colin',
      'add guardian Sylvie Colin',
      'add link Sylvie Colin',
      'add link Sylvie Colin',
    ])
  })

  test('waits for the pupil of another line', ({ assert }) => {
    const guardian = { lastName: 'Martin', firstName: 'Marc', ...OF_LEA }
    const lines = {
      pupils: [{ ...LEA, birthDate: '09/09/2010' }],
      guardians: [{ ...guardian, pupilBirthDate: '09/09/2010' }],
    }
    const held = see(lines)
    assert.include(held, 'held guardian Marc Martin PUPIL_IN_DOUBT')
    const unknown = { ...guardian, pupilFirstName: 'Zoé' }
    assert.deepEqual(see({ guardians: [unknown] }), ['error guardian Marc Martin PUPIL_UNKNOWN'])
  })

  test('leaves the family of the author to a colleague', ({ assert }) => {
    const relatives = new Set(['manager', 'lea'])
    const lines = { guardians: [{ lastName: 'Martin', firstName: 'Marc', ...OF_LEA }] }
    assert.deepEqual(see(lines, { relatives }), ['note link Marc Martin OWN_FAMILY'])
    const note = ['note pupil Léa Martin OWN_FAMILY']
    const changes: Record<string, string>[] = [{ phone: '01 99 00 00 02' }, { className: '2de B' }]
    for (const change of changes) {
      assert.deepEqual(see({ pupils: [{ ...LEA, ...change }] }, { relatives }), note)
    }
    assert.deepEqual(see({ pupils: [{ ...LEA, groupNames: 'Latin' }] }, { relatives }), note)
    assert.deepEqual(see({ pupils: [{ ...LEA, className: '2de A' }] }, { relatives }), [])
    assert.deepEqual(see({ memberships: [{ ...OF_LEA, group: 'Latin' }] }, { relatives }), [
      'note membership Léa Martin, Latin OWN_FAMILY',
    ])
    assert.deepEqual(see({ pupils: [{ ...EMILE }] }, { relatives }), ['add pupil Émile Colin'])
    const teaching = { subject: 'Anglais', place: '2de B', teacher: 'Hélène Faure' }
    assert.deepEqual(see({ courses: [teaching] }, { relatives: new Set(['helene']) }), [
      'error course Anglais, 2de B OWN_FAMILY',
    ])
  })
})

test.group('Import planner | teachers and courses', () => {
  test('asks once who a teacher is', ({ assert }) => {
    const lines = { teachers: [{ lastName: 'FAURE', firstName: 'Hélène', subjects: 'Anglais' }] }
    assert.deepEqual(see(lines), ['doubt teacher Hélène FAURE NAMESAKE'])
    const helene = person('helene', 'Hélène', 'Faure', { isTeacher: true, isNamedTeacher: true })
    const { items } = planLines(lines, schoolState({ people: [helene] }))
    assert.deepEqual(summarize(items), ['change teacher Hélène Faure'])
    const subjectTeachers = new Set(['english helene'])
    assert.deepEqual(see(lines, { people: [helene], subjectTeachers }), [])
  })

  test('says that a new teacher already has a child here', ({ assert }) => {
    const { items } = planLines({ teachers: [{ lastName: 'Martin', firstName: 'Claire' }] })
    assert.deepEqual(summarize(items), ['doubt teacher Claire Martin NAMESAKE'])
    assert.containsSubset(items[0].values, { candidates: [{ ref: 'claire', isGuardian: true }] })
  })

  test('never takes a pupil for a teacher', ({ assert }) => {
    const lines = { teachers: [{ lastName: 'Martin', firstName: 'Léa' }] }
    assert.deepEqual(see(lines), ['add teacher Léa Martin'])
  })

  test('leaves the record of a colleague to the administrator', ({ assert }) => {
    const people = [person('helene', 'Hélène', 'Faure', { isTeacher: true, isNamedTeacher: true })]
    const lines = {
      teachers: [{ lastName: 'Faure', firstName: 'Hélène', phone: '01 99 00 00 09' }],
    }
    assert.deepEqual(see(lines, { people }), ['note teacher Hélène Faure STAFF_RECORD'])
  })

  test('creates a course once, with all its teachers', ({ assert }) => {
    const lines: Lines = {
      teachers: [{ lastName: 'Rey', firstName: 'Enzo' }],
      courses: [
        { subject: 'anglais', place: '2de B', teacher: 'Faure Hélène', hours: '3' },
        { subject: 'Ang', place: '2de B', teacher: 'Enzo REY' },
        { subject: 'Physique', place: '2de B' },
        { subject: 'physique', place: 'Latin', hours: '1h30' },
      ],
    }
    const { items } = planLines(lines)
    assert.deepEqual(summarize(items), [
      'add teacher Enzo Rey',
      'add subject Physique',
      'add course Anglais, 2de B',
      'add course Physique, 2de B',
      'add course Physique, Latin',
    ])
    assert.containsSubset(items[2].values, {
      subjectRef: 'english',
      groupRef: 'b',
      weeklyMinutes: 180,
      teachers: [{ ref: 'helene' }, { ref: 'new:teacher:file:2' }],
    })
  })

  test('adds a teacher to a course without removing the others', ({ assert }) => {
    const course = { id: 'c', subjectId: 'english', groupIds: ['a', 'b'], weeklyMinutes: 180 }
    const courses = [{ ...course, teacherIds: ['enzo'] }]
    const lines = {
      courses: [{ subject: 'Anglais', place: '2de B', teacher: 'Hélène Faure', hours: '3' }],
    }
    const { items } = planLines(lines, schoolState({ courses }))
    assert.deepEqual(summarize(items), ['change course Anglais, 2de B'])
    assert.containsSubset(items[0], { ref: 'c', values: { teachers: [{ ref: 'helene' }] } })
  })

  test('refuses what a borrower would give themselves', ({ assert }) => {
    const lines = { courses: [{ subject: 'Anglais', place: '2de B', teacher: 'Hélène Faure' }] }
    const author = { authorId: 'helene', relatives: new Set(['helene']) }
    assert.deepEqual(see(lines, { ...author, isLent: true }), [
      'error course Anglais, 2de B OWN_COURSE',
    ])
    assert.deepEqual(see(lines, author), ['add course Anglais, 2de B'])
  })

  test('explains each course it cannot read', ({ assert }) => {
    const right = { subject: 'Anglais', place: '2de B' }
    const twins = [
      person('one', 'Hélène', 'Faure', { isTeacher: true }),
      person('two', 'Hélène', 'Faure', { isTeacher: true }),
    ]
    const { items } = planLines(
      {
        courses: [
          { ...right, subject: '' },
          { ...right, place: '2de Z' },
          { ...right, hours: 'trois' },
          { ...right, teacher: 'Inconnu Paul' },
          { ...right, teacher: 'Faure Hélène' },
        ],
      },
      schoolState({ people: twins })
    )
    assert.deepEqual(
      items.map(({ reason }) => reason),
      [
        'SUBJECT_MISSING',
        'PLACE_UNKNOWN',
        'HOURS_UNREADABLE',
        'TEACHER_UNKNOWN',
        'TEACHER_AMBIGUOUS',
      ]
    )
  })
})

test.group('Import planner | classes and rooms', () => {
  test('creates the classes first, for the pupils of the same import', ({ assert }) => {
    const lines: Lines = {
      groups: [
        { name: '2de A', groupKind: 'Classe', level: 'Seconde' },
        { name: '2de C', groupKind: 'classe', level: 'seconde' },
        { name: 'Grec', groupKind: 'Groupe' },
        { name: 'Grec', groupKind: 'Groupe' },
        { name: '1re A', groupKind: 'Classe', level: 'Première' },
        { name: 'X', groupKind: 'Équipe' },
      ],
      pupils: [{ ...LEA }, { ...EMILE, className: '2de C' }],
      memberships: [{ ...OF_LEA, group: 'Grec' }],
    }
    const { items } = planLines(lines)
    assert.deepEqual(summarize(items), [
      'add group 2de C',
      'add group Grec',
      'error group Grec DUPLICATE',
      'error group 1re A LEVEL_UNKNOWN',
      'error group X GROUP_KIND_UNKNOWN',
      'add pupil Émile Colin',
      'add membership Léa Martin, Grec',
    ])
    assert.equal(items[5].values.classRef, 'new:group:class:2de c')
  })

  test('creates and completes rooms', ({ assert }) => {
    const { items } = planLines({
      rooms: [
        { name: 'b201', capacity: '35', types: 'Salle de cours' },
        { name: 'B202', site: 'Site principal', capacity: '24' },
        { name: 'B203', site: 'Annexe' },
        { name: 'B204', types: 'Piscine' },
        { name: 'B205', capacity: 'beaucoup' },
      ],
    })
    assert.deepEqual(summarize(items), [
      'change room B201',
      'add room B202',
      'error room B203 SITE_UNKNOWN',
      'error room B204 ROOM_TYPE_UNKNOWN',
      'error room B205 CAPACITY_UNREADABLE',
    ])
    const sites = [
      { id: 'site', name: 'Site principal' },
      { id: 'other', name: 'Annexe' },
    ]
    const { items: unclear } = planLines({ rooms: [{ name: 'C1' }] }, schoolState({ sites }))
    assert.deepEqual(summarize(unclear), ['error room C1 SITE_MISSING'])
  })

  test('leaves aside the lines that are cut', ({ assert }) => {
    const row = { fileId: 'file', line: 4, values: { name: 'B9' }, isBroken: true } as const
    const kinds = ['groups', 'pupils', 'guardians', 'teachers', 'memberships', 'courses', 'rooms']
    const sheets = Object.fromEntries(kinds.map((kind) => [kind, [row]]))
    const { items } = planImport(sheets, schoolState({ enrolments: [] }), new Map())
    assert.lengthOf(items, kinds.length)
    for (const { action, reason } of items)
      assert.deepEqual([action, reason], ['error', 'LINE_BROKEN'])
  })

  test('reads a large school in a moment', ({ assert }) => {
    const count = 20_000
    const letters = (index: number) =>
      [...String(index)].map((digit) => 'abcdefghij'[Number(digit)]).join('')
    const pupils = Array.from({ length: count }, (_, index) => ({
      lastName: `Nom ${letters(index)}`,
      firstName: 'Lou',
      birthDate: '01/02/2011',
      className: '2de B',
    }))
    const start = performance.now()
    const { items } = planLines({ pupils }, schoolState({ enrolments: [] }))
    assert.lengthOf(items, count)
    assert.isBelow(performance.now() - start, 5000)
  }).timeout(20_000)

  test('refuses a new pupil whom nobody would see', ({ assert }) => {
    const lines = { pupils: [{ ...LEA }, { ...EMILE, className: '' }] }
    assert.deepEqual(see(lines), ['error pupil Émile Colin PLACE_MISSING'])
  })

  test('leaves to the administrator whoever only works at the school', ({ assert }) => {
    const line = { lastName: 'Faure', firstName: 'Hélène', ...OF_LEA }
    const decisions: [string, string][] = [['doubt:guardian:file:2', 'helene']]
    assert.include(
      see({ guardians: [line] }, {}, decisions),
      'error guardian Hélène Faure STAFF_PERSON'
    )
    assert.include(
      see({ guardians: [line] }, { isAdmin: true }, decisions),
      'add link Hélène Faure'
    )
  })

  test('ends a schooling inside the year only', ({ assert }) => {
    const untilOf = (choice: string) => {
      const decisions = new Map([['absent:pupil:lea', choice]])
      const { items } = planLines({ pupils: [{ ...EMILE }] }, schoolState(), decisions)
      return items.find(({ action }) => action === 'absent')!.values.until
    }
    assert.deepEqual(['2026-09-30', '2026-08-31', '2027-07-06', 'keep'].map(untilOf), [
      '2026-09-30',
      null,
      null,
      null,
    ])
  })

  test('never takes a colleague for a pupil, even with a number', ({ assert }) => {
    const paula = person('paula', 'Paula', 'Reis')
    const row = { ...EMILE, lastName: 'Reis', firstName: 'Paula', origin: '77' }
    const state = schoolState({ people: [paula], enrolments: [], guardianships: [] })
    const decisions = new Map([['doubt:pupil:file:2', 'paula']])
    const { items, memory } = planLines({ pupils: [row] }, state, decisions)
    assert.include(summarize(items), 'error pupil Paula Reis STAFF_PERSON')
    assert.isEmpty(memory.numbers)

    const numbered = { ...state, people: [{ ...paula, numbers: { pupil: '77' } }] }
    const lines: Lines = {
      memberships: [{ group: 'Latin', pupilOrigin: '77' }],
      guardians: [{ lastName: 'Colin', firstName: 'Ana', pupilOrigin: '77' }],
    }
    const actions = planLines(lines, numbered).items.map(({ action, reason }) => [action, reason])
    assert.deepEqual(actions, [
      ['error', 'PUPIL_UNKNOWN'],
      ['error', 'PUPIL_UNKNOWN'],
    ])
  })

  test('recognizes a pupil by national number', ({ assert }) => {
    const lea = { ...pupil('lea', 'Léa', 'Martin', '2011-05-04'), nationalNumber: '123456789AB' }
    const people = [lea]
    const row = { ...LEA, nationalNumber: '123 456 789 ab' }
    assert.deepEqual(see({ pupils: [row] }, { people }), [])
    assert.deepEqual(see({ pupils: [{ ...row, birthDate: '05/05/2011' }] }, { people }), [
      'conflict pupil Léa Martin birthDate',
    ])
    const stranger = { ...EMILE, nationalNumber: '123456789AB' }
    assert.include(see({ pupils: [stranger] }, { people }), 'doubt pupil Émile Colin NUMBER_REUSED')
    assert.include(
      see({ pupils: [stranger] }, { people }, [['doubt:pupil:file:2', 'new']]),
      'error pupil Émile Colin NATIONAL_NUMBER_TAKEN'
    )
  })

  test('tells apart two pupils with other national numbers', ({ assert }) => {
    const lea = { ...pupil('lea', 'Léa', 'Martin', '2011-05-04'), nationalNumber: '123456789AB' }
    const other = { ...LEA, nationalNumber: '999999999ZZ', className: '2de A' }
    assert.include(
      see({ pupils: [other] }, { people: [lea] }),
      'doubt pupil Lea MARTIN NATIONAL_NUMBER_DIFFERS'
    )
    const namesake = { ...other, birthDate: '09/09/2010' }
    assert.include(see({ pupils: [namesake] }, { people: [lea] }), 'add pupil Lea MARTIN')
    const wrong = { ...EMILE, nationalNumber: '12' }
    assert.include(see({ pupils: [wrong] }), 'error pupil Émile Colin NATIONAL_NUMBER_WRONG')
  })

  test('adds a missing staff number, and never replaces one', ({ assert }) => {
    const row = { lastName: 'Faure', firstName: 'Hélène', staffNumber: '12A3456789BCD' }
    const teacher = (staffNumber: string | null) => ({
      people: [
        person('helene', 'Hélène', 'Faure', { isTeacher: true, isNamedTeacher: true, staffNumber }),
      ],
      enrolments: [],
      guardianships: [],
    })
    assert.deepEqual(see({ teachers: [row] }, teacher(null)), ['change teacher Hélène Faure'])
    for (const known of ['12A3456789BCD', '99Z9999999ZZZ']) {
      assert.deepEqual(see({ teachers: [row] }, teacher(known)), [
        'note teacher Hélène Faure STAFF_RECORD',
      ])
    }
  })
})

test.group('Import planner | security review', () => {
  const NUMBERED = { ...pupil('emile', 'Émile', 'Colin', '2011-01-27'), numbers: { pupil: '1204' } }

  test('does not trust a pupil number against the names of the line', ({ assert }) => {
    const people = [NUMBERED]
    const nour = { pupilLastName: 'Petit', pupilFirstName: 'Nour', pupilBirthDate: '02/02/2011' }
    const guardian = { lastName: 'Petit', firstName: 'Karim', pupilOrigin: '1204' }
    const mismatch = 'error guardian Karim Petit PUPIL_MISMATCH'
    assert.deepEqual(see({ guardians: [{ ...guardian, ...nour }] }, { people }), [mismatch])
    const born = { pupilBirthDate: '02/02/2011' }
    assert.deepEqual(see({ guardians: [{ ...guardian, ...born }] }, { people }), [mismatch])
    const named = { pupilLastName: 'Petit' }
    assert.deepEqual(see({ guardians: [{ ...guardian, ...named }] }, { people }), [mismatch])
    assert.include(see({ guardians: [guardian] }, { people }), 'add link Karim Petit')
    const membership = { ...nour, pupilOrigin: '1204', group: 'Latin' }
    assert.deepEqual(see({ memberships: [membership] }, { people }), [
      'error membership Nour Petit, Latin PUPIL_MISMATCH',
    ])
  })

  test('gives no course to the former holder of a number', ({ assert }) => {
    const helene = person('helene', 'Hélène', 'Faure', {
      isTeacher: true,
      numbers: { teacher: '5' },
    })
    const lines = {
      teachers: [{ lastName: 'Blanc', firstName: 'Paul', origin: '5' }],
      courses: [{ subject: 'Anglais', place: '2de A', teacher: 'Paul Blanc', teacherOrigin: '5' }],
      headTeachers: [{ teacher: 'Paul Blanc', teacherOrigin: '5', className: '2de A' }],
    }
    const seen = see(lines, { people: [helene] }, [['doubt:teacher:file:2', 'skip']])
    assert.includeMembers(seen, [
      'held course Anglais, 2de A TEACHER_SKIPPED',
      'held head_teacher Paul Blanc, 2de A TEACHER_SKIPPED',
    ])
    const namesake = {
      teachers: [{ lastName: 'Faure', firstName: 'Hélène', origin: '9' }],
      courses: [{ subject: 'Anglais', place: '2de A', teacher: 'Hélène Faure' }],
    }
    const skipped = see(namesake, {}, [['doubt:teacher:file:2', 'skip']])
    assert.include(skipped, 'held course Anglais, 2de A TEACHER_SKIPPED')
  })

  test('does not confirm a hidden contact by its silence', ({ assert }) => {
    const lea = { ...pupil('lea', 'Léa', 'Martin', '2011-05-04'), phone: '0199000001' }
    const guess = (phone: string, state: State) => see({ pupils: [{ ...LEA, phone }] }, state)
    const hidden = { people: [{ ...lea, isContactConfidential: true }] }
    const family = { people: [lea], relatives: new Set(['manager', 'lea']) }
    for (const state of [hidden, family]) {
      assert.deepEqual(guess('0199000001', state), guess('0199000002', state))
    }
    const teacher = { lastName: 'Faure', firstName: 'Hélène' }
    const helene = person('helene', 'Hélène', 'Faure', {
      isTeacher: true,
      isNamedTeacher: true,
      phone: '0199000001',
      staffNumber: '12A3456789BCD',
    })
    const seen = (values: Record<string, string>) =>
      see({ teachers: [{ ...teacher, ...values }] }, { people: [helene] })
    assert.deepEqual(seen({ phone: '0199000001' }), seen({ phone: '0199000002' }))
    assert.deepEqual(seen({ staffNumber: '12A3456789BCD' }), seen({ staffNumber: '99A3456789BCD' }))
  })

  test('asks when a number would move to another pupil', ({ assert }) => {
    const nour = { ...pupil('nour', 'Nour', 'Petit', '2011-02-02'), nationalNumber: '123456789AB' }
    const row = {
      lastName: 'Petit',
      firstName: 'Nour',
      birthDate: '02/02/2011',
      nationalNumber: '123456789AB',
      origin: '1204',
    }
    assert.include(
      see({ pupils: [row] }, { people: [nour, NUMBERED] }),
      'doubt pupil Nour Petit NUMBER_REUSED'
    )
  })

  test('leaves to the administrator a teacher who was a pupil', ({ assert }) => {
    const former = person('emile', 'Émile', 'Colin', {
      birthDate: '2011-01-27',
      wasPupil: true,
      isTeacher: true,
    })
    const refused = 'error pupil Émile Colin STAFF_PERSON'
    assert.include(see({ pupils: [EMILE] }, { people: [former] }), refused)
    assert.notInclude(see({ pupils: [EMILE] }, { people: [former], isAdmin: true }), refused)
  })

  test('refuses words that JavaScript knows', ({ assert }) => {
    const group = { name: 'X', groupKind: 'constructor' }
    assert.deepEqual(see({ groups: [group] }), ['error group X GROUP_KIND_UNKNOWN'])
    const guardian = { ...CLAIRE, firstName: 'Marc', access: 'constructor' }
    assert.deepEqual(see({ guardians: [guardian] }), [
      'error guardian Marc Martin ACCESS_UNREADABLE',
    ])
  })

  test('never takes a staff number for another number', ({ assert }) => {
    const row = { lastName: 'Blanc', firstName: 'Paul', origin: '12A3456789BCD' }
    const { items } = planLines({ teachers: [row] })
    assert.deepEqual(summarize(items), ['error teacher Paul Blanc NUMBER_WRONG'])
    assert.notInclude(JSON.stringify(items), '12A3456789')
    const { items: phones } = planLines({
      teachers: [{ ...row, origin: '', email: '12A3456789BCD' }],
    })
    assert.notInclude(JSON.stringify(phones), '12A3456789')
  })

  test('is not slowed down by a long name or many namesakes', ({ assert }) => {
    const start = performance.now()
    const teacher = 'a '.repeat(20_000)
    assert.deepEqual(see({ courses: [{ subject: 'Anglais', place: '2de A', teacher }] }), [
      'error course Anglais, 2de A TEACHER_UNKNOWN',
    ])
    const names = { lastName: 'Blanc', firstName: 'Paul' }
    const teachers = [
      ...Array.from({ length: 2000 }, (_, index) => ({ ...names, origin: String(index) })),
      ...Array.from({ length: 2000 }, () => names),
    ]
    const { items } = planLines({ teachers })
    const doubts = items.filter(({ action }) => action === 'doubt')
    assert.isTrue(doubts.every(({ values }) => values.candidates!.length <= 50))
    assert.isBelow(performance.now() - start, 5000)
  }).timeout(15_000)
})
