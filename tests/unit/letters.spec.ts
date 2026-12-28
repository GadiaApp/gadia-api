import { test } from '@japa/runner'
import { fillBody, fillLine, findUnknownVariables } from '#services/letters/compose'
import { writeDay, writeMonth, writeTime } from '#services/letters/dates'
import { type Addressee, groupHouseholds } from '#services/letters/households'

const plain = (text: string) => text.replace(/\s/g, ' ')

const at = (
  name: string,
  postalAddress: string | null,
  isContactConfidential = false
): Addressee => ({ id: name, name, postalAddress, isContactConfidential })

test.group('Letters | text', () => {
  test('refuses what a letter of this kind does not know', ({ assert }) => {
    assert.deepEqual(findUnknownVariables('{élève} le {jour} {motif}', 'absences'), [
      'jour',
      'motif',
    ])
    assert.deepEqual(findUnknownVariables('{élève}'.normalize('NFD'), 'summons'), [])
  })

  test('gives one line to each absence, when they are alone', ({ assert }) => {
    const values = { élève: 'Léa Martin', absences: ['lundi', 'mardi'] }
    assert.deepEqual(fillBody('Bonjour,\nici {élève}\r\n\r\n{absences}\n\n\nFin', values), [
      { text: 'Bonjour,\nici Léa Martin' },
      { items: ['lundi', 'mardi'] },
      { text: 'Fin' },
    ])
    assert.equal(fillLine('Absences : {absences}', values), 'Absences : lundi ; mardi')
  })

  test('never reads a value again', ({ assert }) => {
    const values = { élève: '{classe} $& #eval("1")', classe: '2de B' }
    assert.equal(fillLine('{élève}, {classe}', values), '{classe} $& #eval("1"), 2de B')
  })

  test('writes the days, the months and the hours in French', ({ assert }) => {
    assert.equal(plain(writeDay('2026-10-05')), 'lundi 5 octobre 2026')
    assert.equal(plain(writeDay('2026-10-01')), 'jeudi 1er octobre 2026')
    assert.equal(plain(writeMonth('2026-10')), 'octobre 2026')
    assert.equal(writeTime(485), '8\u00a0h\u00a005')
  })
})

test.group('Letters | households', () => {
  test('writes once to those who live at the same place', ({ assert }) => {
    const found = groupHouseholds([
      at('Anna', '3 rue des Lilas\n25000 Besançon'),
      at('Bruno', '3, Rue des Lilas \n 25000 BESANCON'),
      at('Carla', '8 rue du Pont\n25000 Besançon'),
    ])
    assert.deepEqual(
      found.map(({ recipients }) => recipients.map(({ name }) => name)),
      [['Anna', 'Bruno'], ['Carla']]
    )
    assert.deepEqual(found[0].address, ['3 rue des Lilas', '25000 Besançon'])
  })

  test('writes to each person whose address nobody knows', ({ assert }) => {
    const found = groupHouseholds([at('Anna', null), at('Bruno', ' ')])
    assert.deepEqual(
      found.map(({ missing, address }) => [missing, address]),
      [
        ['unknown', []],
        ['unknown', []],
      ]
    )
  })

  test('never writes a hidden address, not even for somebody else', ({ assert }) => {
    const found = groupHouseholds([
      at('Anna', '3 rue des Lilas', true),
      at('Bruno', '3 RUE des lilas'),
      at('Carla', '8 rue du Pont'),
    ])
    assert.deepEqual(
      found.map(({ recipients, missing }) => [recipients.length, missing]),
      [
        [1, 'hidden'],
        [1, 'hidden'],
        [1, null],
      ]
    )
    assert.notInclude(JSON.stringify(found).toLowerCase(), 'lilas')
  })
})
