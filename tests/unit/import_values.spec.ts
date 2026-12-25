import { test } from '@japa/runner'
import {
  readAccess,
  readBirthDate,
  readList,
  readMinutes,
  sameWords,
} from '#services/import/values'

test.group('Values of an import', () => {
  test('read the usual ways to write a day', ({ assert }) => {
    const today = '2026-10-01'
    for (const text of ['27/01/2011', '27-01-2011', '27.1.2011', '2011-01-27', ' 27/01/2011 ']) {
      assert.equal(readBirthDate(text, today), '2011-01-27')
    }
    for (const text of ['31/02/2011', '27/01/11', '01/27/2011', '2030-01-01', '1850-01-01', 'x']) {
      assert.isNull(readBirthDate(text, today))
    }
  })

  test('read the usual ways to write a duration', ({ assert }) => {
    const expected = [
      ['3', 180],
      ['3,5', 210],
      ['1.5', 90],
      ['3h30', 210],
      ['3 h', 180],
      ['0h55', 55],
      ['45 min', 45],
    ] as const
    for (const [text, minutes] of expected) assert.equal(readMinutes(text), minutes)
    for (const text of ['0', '-1', '3h75', '51', 'beaucoup', '1,333']) {
      assert.isNull(readMinutes(text))
    }
  })

  test('read lists and levels of access', ({ assert }) => {
    assert.deepEqual(readList('Anglais, Latin | Grec,,anglais'), ['Anglais', 'Latin', 'Grec'])
    assert.equal(readAccess('ACCÈS COMPLET'), 'full')
    assert.equal(readAccess('Suivi'), 'follow')
    assert.equal(readAccess('aucun accès'), 'none')
    assert.isNull(readAccess('Mère'))
  })

  test('compare words without their accents nor their marks', ({ assert }) => {
    assert.isTrue(sameWords('LEFÈVRE-DUVAL', 'Lefevre Duval'))
    assert.isFalse(sameWords('Colin', 'Collin'))
    assert.isFalse(sameWords('', ''))
  })
})
