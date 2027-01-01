import { test } from '@japa/runner'
import { readOfficialFile } from '#services/import/official/official_file'
import { toSheets } from '#services/import/official/official_rows'
import { townName } from '#services/import/official/towns'
import { planImport } from '#services/import/planner'
import type { SchoolState } from '#services/import/plan_types'
import { person, knownSubject, pupil, schoolState, summarize } from '#tests/helpers/import_state'
import { officialFiles } from '#tests/helpers/official_files'

type Kind = keyof typeof officialFiles
const EVERY = Object.keys(officialFiles) as Kind[]

async function sheetsOf(kinds: Kind[], change = (text: string) => text) {
  const files = kinds.map(async (kind) => {
    const text = change(officialFiles[kind]()).replace('ISO-8859-15', 'UTF-8')
    const { kind: read, root } = await readOfficialFile(Buffer.from(text))
    return { id: kind, kind: read, root }
  })
  return toSheets(await Promise.all(files))
}

const empty = (more: Partial<SchoolState> = {}) =>
  schoolState({ groups: [], people: [], enrolments: [], guardianships: [], ...more })

async function see(kinds: Kind[], state = empty(), change?: (text: string) => string) {
  return summarize(planImport(await sheetsOf(kinds, change), state, new Map()).items)
}

test.group('Official rows', () => {
  test('bring a whole school', async ({ assert }) => {
    assert.sameMembers(await see(EVERY), [
      'add group 2A',
      'add group 2ANG2',
      'add pupil Émile COLIN',
      'note pupil Nour PETIT PUPIL_GONE',
      'add guardian Ana COLIN',
      'add link Ana COLIN',
      'add guardian Jo MOREL',
      'add link Jo MOREL',
      'add teacher Hélène FAURE',
      'add teacher Paule BLANC',
      'add course Anglais, 2A',
      'add course Anglais, 2ANG2',
      'add head_teacher Hélène FAURE, 2A',
    ])
  })

  test('propose a full access to a legal guardian only', async ({ assert }) => {
    const { items } = planImport(await sheetsOf(EVERY), empty(), new Map())
    const links = items.filter(({ subject }) => subject === 'link')
    assert.deepEqual(
      links.map(({ values }) => [values.proposed, values.access]),
      [
        ['full', null],
        ['none', null],
      ]
    )
  })

  test('find the level from the training, or say that it is unknown', async ({ assert }) => {
    const { items } = planImport(await sheetsOf(EVERY), empty(), new Map())
    assert.equal(items.find(({ label }) => label === '2A')?.values.levelRef, 'seconde')
    const levels = [{ id: 'other', name: 'Terminale' }]
    assert.include(await see(EVERY, empty({ levels })), 'note group 2A LEVEL_NOT_FOUND')
    const twins = [
      { id: 'one', name: '2de générale' },
      { id: 'two', name: '2de pro' },
    ]
    assert.include(await see(EVERY, empty({ levels: twins })), 'note group 2A LEVEL_NOT_FOUND')
  })

  test('find a class by its long name, and a subject by its code', async ({ assert }) => {
    const groups = [
      { id: 'a', kind: 'class' as const, name: 'Seconde A', levelId: 'seconde', isWaiting: false },
    ]
    const subjects = [knownSubject('english', 'Langue 1', 'L1', { code: '030201' })]
    const seen = await see(EVERY, empty({ groups, subjects }))
    assert.notInclude(seen, 'add group 2A')
    assert.include(seen, 'add course Langue 1, Seconde A')
    assert.isEmpty(seen.filter((line) => line.startsWith('add subject')))
  })

  test('create a subject once, with its code', async ({ assert }) => {
    const { items } = planImport(await sheetsOf(EVERY), empty({ subjects: [] }), new Map())
    const added = items.filter(({ subject }) => subject === 'subject')
    assert.deepEqual(
      added.map(({ values }) => [values.name, values.code]),
      [['Anglais', '030201']]
    )
  })

  test('wait for a teacher in doubt', async ({ assert }) => {
    const people = [person('helene', 'Hélène', 'Faure', { isGuardian: true })]
    const seen = await see(EVERY, empty({ people }))
    assert.includeMembers(seen, [
      'doubt teacher Hélène FAURE NAMESAKE',
      'held course Anglais, 2A TEACHER_IN_DOUBT',
      'held head_teacher Hélène FAURE, 2A TEACHER_IN_DOUBT',
    ])
  })

  test('recognize a teacher by staff number', async ({ assert }) => {
    const known = person('helene', 'Hélène', 'Faure', {
      isTeacher: true,
      staffNumber: '09A9912345XYZ',
    })
    const seen = await see(EVERY, empty({ people: [known] }))
    assert.notInclude(seen.join('\n'), 'doubt')
  })

  test('show a pupil who has left among those to end', async ({ assert }) => {
    const people = [pupil('nour', 'Nour', 'Petit', '2011-02-02')]
    const groups = [
      { id: 'a', kind: 'class' as const, name: '2A', levelId: null, isWaiting: false },
    ]
    const enrolments = [
      { pupilId: 'nour', groupId: 'a', kind: 'class' as const, startsOn: '2026-09-01' },
    ]
    const state = empty({ people, groups, enrolments })
    const { items } = planImport(await sheetsOf(EVERY), state, new Map())
    const absent = items.find(({ action }) => action === 'absent')
    assert.deepInclude(absent?.values, { leftOn: '2026-09-15', until: null })
  })

  test('know the classes from the pupils alone', async ({ assert }) => {
    assert.sameMembers(await see(['pupils']), [
      'add group 2A',
      'add group 2ANG2',
      'add pupil Émile COLIN',
      'note pupil Nour PETIT PUPIL_GONE',
    ])
  })

  test('leave aside a course without a known subject', async ({ assert }) => {
    const seen = await see(EVERY, empty(), (text) => text.replaceAll('CODE="030202"', 'CODE="1"'))
    assert.include(seen, 'error course 2ANG2 SUBJECT_MISSING')
  })

  test('give the birth place as a name', async ({ assert }) => {
    const placeOf = async (change?: (text: string) => string) => {
      const { pupils } = await sheetsOf(['pupils'], change)
      return pupils![0].values.birthPlace
    }
    assert.equal(await placeOf(), 'Lyon')
    assert.equal(await placeOf((text) => text.replace('69123', '99999')), '')
    const abroad = '<VILLE_NAISS>Porto</VILLE_NAISS><CODE_COMMUNE_INSEE_NAISS>'
    const isAbroad = (text: string) => text.replace('<CODE_COMMUNE_INSEE_NAISS>', abroad)
    assert.equal(await placeOf(isAbroad), 'Porto')
  })

  test('keep the name of a town before its merger', ({ assert }) => {
    assert.equal(townName('50129', '2011-01-27'), 'Cherbourg-Octeville')
    assert.equal(townName('50129', '2020-01-27'), 'Cherbourg-en-Cotentin')
    assert.equal(townName('2a004', null), 'Ajaccio')
  })

  test('count the groups of a pupil once', async ({ assert }) => {
    const { pupils } = await sheetsOf(['pupils'], (text) => {
      const [line] = /<ELEVE ELEVE_ID="1204".*?<\/ELEVE>/s.exec(text)!
      const [group] = /<STRUCTURE><CODE_STRUCTURE>2ANG2.*?<\/STRUCTURE>/s.exec(text)!
      return text.replace(line, line.repeat(3)).replace(group, group.repeat(500))
    })
    const lists = pupils!.map(({ values }) => values.groupNames)
    assert.deepEqual(lists, ['2ANG2', '', '', ''])
  })

  test('compare a large school in a few seconds', async ({ assert }) => {
    const [before, after] = officialFiles.pupils().split('<ELEVES>')
    const [list, end] = after.split('</ELEVES>')
    const [one] = list.split('<ELEVE ELEVE_ID="1205">')
    const [head, places] = end.split('<STRUCTURES>')
    const [place, tail] = places.split('</STRUCTURES>')
    const repeat = (text: string) =>
      Array.from({ length: 3000 }, (_, index) =>
        text
          .replace('"1204"', `"${index}"`)
          .replace('9912345678K', `${1_000_000_000 + index}K`)
          .replace('COLIN', `COLIN ${index}`)
      ).join('')
    const text = `${before}<ELEVES>${repeat(one)}</ELEVES>${head}<STRUCTURES>${repeat(place)}</STRUCTURES>${tail}`
    const { kind, root } = await readOfficialFile(Buffer.from(text.replace('ISO-8859-15', 'UTF-8')))
    const start = performance.now()
    const { items } = planImport(toSheets([{ id: 'big', kind, root }]), empty(), new Map())
    assert.isBelow(performance.now() - start, 3000)
    assert.lengthOf(
      items.filter(({ subject, action }) => subject === 'pupil' && action === 'add'),
      3000
    )
  }).timeout(10_000)
})
