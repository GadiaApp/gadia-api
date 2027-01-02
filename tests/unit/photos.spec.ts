import { test } from '@japa/runner'
import { cleanJpeg } from '#services/photos/jpeg'
import { matchNames } from '#services/photos/name_match'
import { makePhoto } from '#tests/helpers/photos'

test.group('Content of a photo', () => {
  test('loses what it says besides the image', ({ assert }) => {
    const dirty = makePhoto({ said: 'GPS 44.83 -0.57', after: 'GPS 44.83 -0.57' })
    const clean = cleanJpeg(dirty)!
    assert.deepEqual([clean.width, clean.height], [350, 450])
    assert.isTrue(clean.content.equals(makePhoto()))
  })

  test('is refused when it does not go from its start to its end', ({ assert }) => {
    const photo = makePhoto()
    for (const wrong of [
      Buffer.alloc(0),
      Buffer.from('<svg></svg>'),
      photo.subarray(0, 4),
      photo.subarray(0, 20),
      photo.subarray(0, -2),
      photo.subarray(2),
      Buffer.concat([photo.subarray(0, 2), photo.subarray(-2)]),
    ])
      assert.isNull(cleanJpeg(wrong))
  })
})

test.group('Names of the photos', () => {
  const person = (id: string, lastName: string, firstName: string, more = {}) => ({
    ...{ id, lastName, firstName, usageName: null, nationalNumber: null },
    ...{ isPhotoAllowed: true, ...more },
  })
  const people = [
    person('1', 'Lefèvre-Duval', 'Chloé', { nationalNumber: '1234567890A' }),
    person('2', 'Martin', 'Léa', { usageName: 'Roux' }),
    person('3', 'Petit', 'Hugo'),
    person('4', 'Petit', 'Hugo'),
    person('5', 'Vidal', 'Oscar', { isPhotoAllowed: false }),
  ]

  test('give each file to one person, or to nobody', ({ assert }) => {
    const names = [
      'LEFEVRE_DUVAL.chloe.jpg',
      'Martin-Léa.JPG'.normalize('NFD'),
      'PETIT Hugo.png',
      'Vidal Oscar.jpg',
      'Chloé Lefèvre-Duval.jpg',
      '.DS_Store',
    ]
    assert.deepEqual(matchNames(names, 'name', people), [
      { personId: '1', doubt: null },
      { personId: '2', doubt: null },
      { personId: null, doubt: 'several' },
      { personId: null, doubt: 'refused' },
      { personId: null, doubt: 'unknown' },
      { personId: null, doubt: 'unknown' },
    ])
    assert.deepEqual(matchNames(['1234567890a.jpg', '9.jpg'], 'number', people), [
      { personId: '1', doubt: null },
      { personId: null, doubt: 'unknown' },
    ])
  })

  test('give nothing when two files are for the same person', ({ assert }) => {
    const doubts = matchNames(['Martin Léa.jpg', 'Roux Léa.jpg'], 'name', people)
    assert.deepEqual(doubts, [
      { personId: null, doubt: 'repeated' },
      { personId: null, doubt: 'repeated' },
    ])
  })
})
