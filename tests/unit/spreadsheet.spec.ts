import { test } from '@japa/runner'
import { writeAddress, writePhone, writeSpreadsheet } from '#services/spreadsheet'

const cellOf = (text: string) => writeSpreadsheet([[text]]).slice(1, -2)

test.group('Spreadsheet', () => {
  test('opens with its accents and its columns', ({ assert }) => {
    const text = writeSpreadsheet([
      ['Nom', 'Classe'],
      ['Élan "Zoé"', null],
      ['a;b', 12],
    ])
    assert.equal(text, '\uFEFF"Nom";"Classe"\r\n"Élan ""Zoé""";""\r\n"a;b";"12"\r\n')
  })

  test('never lets a cell become a formula', ({ assert }) => {
    const signs = ['=', '+', '-', '@', '＝', '＋', '－', '＠']
    const starts = ['', ' ', '\t', '\r', '\n', '\u00A0', '\uFEFF', '\u200B']
    for (const start of starts) {
      for (const sign of signs) {
        const text = `${start}${sign}1+1`
        assert.equal(cellOf(text), `"'${text}"`, JSON.stringify(text))
      }
    }
    assert.equal(cellOf('\tMartin'), `"'\tMartin"`)
  })

  test('protects a sheet that expects commas', ({ assert }) => {
    assert.equal(cellOf('Jean,=1+1'), `"Jean,'=1+1"`)
    assert.equal(cellOf('Jean; "@x'), `"Jean; ""'@x"`)
    assert.equal(cellOf('3 rue Haute, 69000 Lyon'), '"3 rue Haute, 69000 Lyon"')
  })

  test('leaves the ordinary names alone', ({ assert }) => {
    for (const name of ['Martin-Roy', 'D’Arc', 'a+b@example.test', '2de B', "O'Neil"]) {
      assert.equal(cellOf(name), `"${name}"`)
    }
  })

  test('writes the phone numbers so that they stay whole', ({ assert }) => {
    assert.equal(writePhone('+33639981479'), '06 39 98 14 79')
    assert.equal(writePhone('0639981479'), '06 39 98 14 79')
    assert.equal(writePhone('00 33 6 39 98 14 79'), '06 39 98 14 79')
    assert.equal(writePhone('+44 20 7946 0000'), '00 44 20 7946 0000')
    assert.equal(writePhone('poste 12'), 'poste 12')
    assert.isNull(writePhone(null))
  })

  test('writes an address on one line', ({ assert }) => {
    assert.equal(writeAddress('3 rue Haute\r\n69000 Lyon\n'), '3 rue Haute, 69000 Lyon')
    assert.isNull(writeAddress(null))
  })
})
