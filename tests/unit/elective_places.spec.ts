import { test } from '@japa/runner'
import ElectivePlaces from '#services/year_plan/elective_places'

interface Case {
  groups: [string, number][]
  /**
   * Groups of the other pupils
   */
  others?: number[][]
  most?: number
}

const pupil = (subjectIds: string[], groups: number[] = []) => ({ id: 'p', subjectIds, groups })

function openPlaces({ groups, others = [], most = 1 }: Case) {
  const opened = groups.map(([subjectId, block]) => ({ subjectId, block }))
  const pupils = others.map((ranks, index) => ({ id: `${index}`, subjectIds: [], groups: ranks }))
  const sizes = new Map(['maths', 'svt', 'ses'].map((id) => [id, most]))
  return new ElectivePlaces(opened, pupils, 3, sizes)
}

test.group('Places in elective groups', () => {
  test('gives the choices with the fewest changes first, never the present one', ({ assert }) => {
    const places = openPlaces({
      groups: [
        ['maths', 0],
        ['svt', 1],
        ['svt', 2],
        ['maths', 2],
      ],
    })
    assert.deepEqual(places.list(pupil(['maths', 'svt'], [0, 1])), [
      [0, 2],
      [3, 1],
    ])
  })

  test('leaves a pupil in a group that is full, and lets nobody else in', ({ assert }) => {
    const places = openPlaces({
      groups: [
        ['maths', 0],
        ['svt', 1],
        ['svt', 2],
      ],
      others: [[0]],
    })
    assert.isFalse(places.hasPlace(pupil(['maths', 'svt'])))
    assert.deepEqual(places.list(pupil(['maths', 'svt'], [0, 1])), [[0, 2]])
  })

  const reasons: [string, Case, object, object | null][] = [
    [
      'a subject has no group',
      { groups: [['maths', 0]] },
      { code: 'no_group', subjects: [{ subjectId: 'svt', block: null }] },
      { subjectId: 'svt', block: 1 },
    ],
    [
      'two subjects only exist in one block',
      {
        groups: [
          ['maths', 0],
          ['svt', 0],
        ],
      },
      {
        code: 'same_block',
        subjects: [
          { subjectId: 'maths', block: 0 },
          { subjectId: 'svt', block: 0 },
        ],
      },
      { subjectId: 'maths', block: 1 },
    ],
    [
      'the only group is full',
      {
        groups: [
          ['maths', 0],
          ['svt', 1],
        ],
        others: [[1]],
      },
      { code: 'full', subjects: [{ subjectId: 'svt', block: 1 }] },
      { subjectId: 'svt', block: 1 },
    ],
  ]
  for (const [name, given, reason, opening] of reasons) {
    test(`says why, and which group would help: ${name}`, ({ assert }) => {
      const places = openPlaces(given)
      assert.deepEqual(places.explain(pupil(['maths', 'svt'])), reason)
      assert.deepEqual(places.suggest(pupil(['maths', 'svt'])), opening)
    })
  }
})
