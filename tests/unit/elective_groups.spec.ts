import { test } from '@japa/runner'
import ElectiveQuestion, { nameGroups } from '#services/year_plan/elective_groups'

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
    assert.lengthOf(long, 50)
    assert.isTrue(long.endsWith(' 1A'))
  })
})
