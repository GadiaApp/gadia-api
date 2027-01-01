import { test } from '@japa/runner'
import { gatherOptions } from '#services/year_plan/option_groups'

/**
 * "takes" pupils of a class of "size" follow the option
 */
const classOf = (classId: string, size: number, takes: number) =>
  Array.from({ length: size }, (_, rank) => ({
    ...{ id: `${classId}${rank}`, classId, isKept: false, subjectIds: [] },
    optionIds: rank < takes ? ['latin'] : [],
  }))

const describe = (pupils: Parameters<typeof gatherOptions>[0]) =>
  gatherOptions(pupils, 20).map(({ classIds, pupilIds, isWholeClass }) => [
    classIds.join('+'),
    pupilIds.length,
    isWholeClass,
  ])

test.group('Groups of the options', () => {
  test('share a group between classes until it is full', ({ assert }) => {
    const pupils = [...classOf('a', 30, 12), ...classOf('b', 30, 9), ...classOf('c', 30, 8)]
    assert.deepEqual(describe(pupils), [
      ['a+c', 20, false],
      ['b', 9, false],
    ])
  })

  test('need no group when a whole class follows the option', ({ assert }) => {
    const pupils = [...classOf('a', 15, 15), ...classOf('b', 30, 3)]
    assert.deepEqual(describe(pupils), [
      ['a', 15, true],
      ['b', 3, false],
    ])
  })

  test('leave out the pupils without a class', ({ assert }) => {
    const pupils = classOf('a', 3, 3).map((one) => ({ ...one, classId: null }))
    assert.isEmpty(describe(pupils))
  })
})
