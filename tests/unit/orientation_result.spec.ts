import { test } from '@japa/runner'
import { findResult, type Requested } from '#services/year_plan/orientation_result'

const TRAININGS = new Map(
  ['general', 'sti'].map((id) => [id, { id, levelId: 'premiere', hasElectives: id === 'general' }])
)
const ask = (
  stage: Requested['stage'],
  rank: number,
  trainingId: string | null,
  ...subjectIds: string[]
): Requested => ({ stage, rank, levelId: 'premiere', trainingId, subjectIds })

test.group('Result of the orientation', () => {
  const intention = ask('intention', 1, 'general', 'maths')
  const second = ask('final', 2, 'general', 'arts')
  const first = ask('final', 1, 'sti')

  const CASES: [string, Requested[], string | null, string | null, string[]][] = [
    ['the first intention as long as nothing is final', [intention], null, 'general', ['maths']],
    ['the first final request', [second, first, intention], null, 'sti', []],
    [
      'the decision, with the electives asked for it',
      [first, second],
      'general',
      'general',
      ['arts'],
    ],
    ['a decision that the pupil did not ask', [second], 'sti', 'sti', []],
    ['electives without any training', [ask('final', 1, null, 'maths')], null, null, ['maths']],
  ]
  for (const [name, requests, decidedId, trainingId, subjectIds] of CASES)
    test(`takes ${name}`, ({ assert }) => {
      const result = findResult(requests, decidedId, TRAININGS)
      assert.deepEqual(result, { levelId: 'premiere', trainingId, subjectIds })
    })

  test('knows nothing of a pupil who asked nothing', ({ assert }) => {
    assert.isNull(findResult([], null, TRAININGS))
  })
})
