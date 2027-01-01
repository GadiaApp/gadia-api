import { test } from '@japa/runner'
import type { SchoolState } from '#services/import/plan_types'
import { planLines, knownSubject, pupil, schoolState, summarize } from '#tests/helpers/import_state'

const LEA = {
  lastName: 'Martin',
  firstName: 'Léa',
  birthDate: '04/05/2011',
  level: 'Première',
}
const EMILE = { ...LEA, lastName: 'Colin', firstName: 'Émile', birthDate: '27/01/2011' }
const WAITING = 'Première, à répartir'

/**
 * Léa is in 2de A and goes to Première. HLP is taught as two subjects.
 */
const state = (more: Partial<SchoolState> = {}) =>
  schoolState({
    levels: [
      { id: 'seconde', name: 'Seconde' },
      { id: 'premiere', name: 'Première' },
    ],
    nextLevels: new Map([['lea', 'premiere']]),
    subjects: [
      knownSubject('maths', 'Mathématiques', 'Maths'),
      knownSubject('spe-maths', 'Spécialité mathématiques', 'Spé maths', { isElective: true }),
      knownSubject('pc', 'Spécialité physique-chimie', 'Spé PC', { isElective: true }),
      knownSubject('hlp', 'Spécialité HLP', 'Spé HLP', { isElective: true }),
      knownSubject('hlp-l', 'Spécialité HLP (lettres)', 'HLP L', { wholeId: 'hlp' }),
      knownSubject('latin', 'Latin', 'Latin'),
    ],
    ...more,
  })

const see = (line: object, known = state(), decisions = new Map<string, string>()) =>
  summarize(planLines({ choices: [{ ...LEA, ...line }] }, known, decisions).items)

const namesOf = (line: object) => {
  const { items } = planLines({ choices: [{ ...LEA, ...line }] }, state())
  const { subjects = [], options = [] } = items[0].values
  return [...subjects, ...options].map(({ ref }) => ref)
}

test.group('Import | choices of the pupils', () => {
  const NAMES: [string, object, string[]][] = [
    ['an elective before the subject of everybody', { specialities: 'Maths' }, ['spe-maths']],
    ['the subject of everybody for an option', { options: 'Mathématiques' }, ['maths']],
    ['usual short names', { specialities: 'PC, HLP' }, ['pc', 'hlp']],
    ['the whole of a part', { specialities: 'HLP (lettres)' }, ['hlp']],
    ['one column for each', { speciality1: 'Maths', speciality2: 'PC' }, ['spe-maths', 'pc']],
  ]
  for (const [name, line, ids] of NAMES)
    test(`find ${name}`, ({ assert }) => assert.deepEqual(namesOf(line), ids))

  test('find an elective by its name before the school marks it', ({ assert }) => {
    const unmarked = state()
    const subjects = unmarked.subjects.map((one) => ({ ...one, isElective: false }))
    const line = { ...LEA, specialities: 'Maths' }
    const { items } = planLines({ choices: [line] }, { ...unmarked, subjects })
    assert.deepEqual(
      items[0].values.subjects?.map(({ ref }) => ref),
      ['spe-maths']
    )
  })

  test('add what is new, and say nothing of what is known', ({ assert }) => {
    const line = { specialities: 'Maths, PC', options: 'Latin' }
    assert.deepEqual(see(line), ['add choice Léa Martin'])
    const choice = { levelId: 'premiere', subjectIds: ['pc', 'spe-maths'], optionIds: ['latin'] }
    assert.isEmpty(see(line, state({ choices: new Map([['lea', choice]]) })))
  })

  test('keep what the school typed unless somebody decides otherwise', ({ assert }) => {
    const choice = { levelId: 'premiere', subjectIds: ['hlp'], optionIds: null }
    const known = state({ choices: new Map([['lea', choice]]) })
    const line = { specialities: 'Maths' }
    assert.deepEqual(see(line, known), ['conflict choice Léa Martin subjects'])
    const decided = new Map([['conflict:lea:subjects', 'file']])
    assert.include(see(line, known, decided), 'change choice Léa Martin')
  })

  test('make a newcomer wait in the group of the level', ({ assert }) => {
    const { items } = planLines(
      {
        choices: [
          { ...EMILE, specialities: 'Maths' },
          { ...EMILE, firstName: 'Nour' },
        ],
      },
      state()
    )
    assert.deepEqual(summarize(items), [
      `add group ${WAITING}`,
      'add pupil Émile Colin',
      'add choice Émile Colin',
      'add pupil Nour Colin',
    ])
  })

  test('make a pupil wait when the file gives another level without any choice', ({ assert }) => {
    assert.isEmpty(see({}))
    assert.deepEqual(see({ level: 'Seconde' }), [
      'add group Seconde, à répartir',
      'add membership Léa Martin, Seconde, à répartir',
    ])
  })

  test('refuse what nobody can be sure of', ({ assert }) => {
    assert.deepEqual(see({ specialities: 'Poterie' }), ['error choice Léa Martin SUBJECT_UNKNOWN'])
    assert.deepEqual(see({ level: 'CM2' }), ['error choice Léa Martin LEVEL_UNKNOWN'])
    const relatives = new Set(['lea'])
    assert.deepEqual(see({ specialities: 'PC' }, state({ relatives })), [
      'note choice Léa Martin OWN_FAMILY',
    ])
    const people = [{ ...pupil('claire', 'Léa', 'Martin', '2011-05-04'), isPupil: false }]
    const staff = people.map((one) => ({ ...one, wasPupil: false, isTeacher: true }))
    assert.notInclude(see({ specialities: 'PC' }, state({ people: staff })).join(), 'change')
    assert.deepEqual(see({ specialities: 'PC' }, state({ isLent: true })), [
      'error choice Léa Martin NOT_LENT',
    ])
  })
})
