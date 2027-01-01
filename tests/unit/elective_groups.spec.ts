import { test } from '@japa/runner'
import ElectiveQuestion, { nameGroups, nameSubjects } from '#services/year_plan/elective_groups'

const offer = (subjectId: string) => ({ subjectId, minSize: 1, maxSize: 35, maxTogether: 3 })

test.group('Elective groups', () => {
  test('keeps the pupils of a class together', ({ assert }) => {
    const pupils = ['b', 'a', 'b', 'a'].map((classId, index) => ({
      ...{ id: `p${index}`, subjectIds: ['maths'], classId },
    }))
    const question = new ElectiveQuestion(pupils, 1, [offer('maths')])
    const { subjects, choices } = question.ask()
    const share = { choiceId: choices[0].id, size: 2 }
    const content = question.read({
      groups: [0, 0].map((block) => ({ subjectId: subjects[0].id, block })),
      shares: [0, 1].map((rank) => ({ ...share, groups: [rank] })),
    })
    const first = content.pupils.filter(({ groups }) => groups[0] === 0).map(({ id }) => id)
    assert.sameMembers(first, ['p1', 'p3'])
  })

  test('tells the groups apart by block and letter, within the length of a name', ({ assert }) => {
    const groups = [0, 0, 1].map((block) => ({ subjectId: 's', block }))
    const names = nameGroups(groups, 'Première', new Map([['s', 'Maths']]))
    assert.deepEqual(names, ['Première Maths 1A', 'Première Maths 1B', 'Première Maths 2A'])
    const [long] = nameGroups(groups, 'N'.repeat(60), new Map([['s', 'Maths']]))
    assert.isAtMost(long.length, 50)
    assert.isTrue(long.endsWith(' 1A'))
  })

  test('never gives one name to the groups of two subjects', ({ assert }) => {
    const shortName = 'Spécialité LLCE angl'
    const subjects = nameSubjects([
      { id: 'llce', name: 'Spécialité LLCE anglais', shortName },
      { id: 'amc', name: 'Spécialité LLCE anglais monde contemporain', shortName },
      { id: 'maths', name: 'Spécialité mathématiques', shortName: 'Maths' },
    ])
    const groups = ['llce', 'amc', 'maths'].map((subjectId) => ({ subjectId, block: 0 }))
    assert.deepEqual(nameGroups(groups, 'Première', subjects), [
      'Première Spécialité LLCE anglais 1A',
      'Première Spécialité LLCE anglais monde contemp 1A',
      'Première Maths 1A',
    ])
    const [one, other] = nameGroups(groups, 'N'.repeat(60), subjects)
    assert.notEqual(one, other)
  })
})
