import { test } from '@japa/runner'
import { shareByTraining } from '#services/year_plan/training_shares'

const place = (id: string, ...trainingIds: string[]) => ({ id, trainingIds })
const pupil = (id: string, trainingId: string | null) => ({ id, trainingId })
const describe = (shares: ReturnType<typeof shareByTraining<ReturnType<typeof pupil>>>) =>
  shares
    .map(({ classIds, pupils }) => [classIds.toSorted().join(), pupils.map(({ id }) => id).join()])
    .toSorted(([one], [other]) => one.localeCompare(other))

test.group('Shares of a level', () => {
  const pupils = [pupil('p1', 'general'), pupil('p2', 'sti'), pupil('p3', 'stl')]

  test('calculates apart the classes that share no training', ({ assert }) => {
    const classes = [place('a', 'general'), place('b', 'general'), place('c', 'sti', 'stl')]
    assert.deepEqual(describe(shareByTraining(classes, pupils)), [
      ['a,b', 'p1'],
      ['c', 'p2,p3'],
    ])
  })

  test('keeps together what a class without a training joins', ({ assert }) => {
    const classes = [place('a', 'general'), place('b', 'sti'), place('c')]
    assert.deepEqual(describe(shareByTraining(classes, pupils)), [['a,b,c', 'p1,p2,p3']])
  })

  test('leaves out the pupils whom no class takes', ({ assert }) => {
    const classes = [place('a', 'general')]
    assert.deepEqual(describe(shareByTraining(classes, pupils)), [['a', 'p1']])
  })

  test('makes one share of a level without trainings', ({ assert }) => {
    const alike = [pupil('p1', null), pupil('p2', null)]
    assert.deepEqual(describe(shareByTraining([place('a'), place('b')], alike)), [['a,b', 'p1,p2']])
  })
})
