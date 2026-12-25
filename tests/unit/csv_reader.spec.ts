import { test } from '@japa/runner'
import { MAX_COLUMNS, MAX_ROWS, readCsv } from '#services/import/csv_reader'

const read = (text: string) => readCsv(Buffer.from(text))

test.group('CSV reader', () => {
  test('reads semicolons, commas and tabs', ({ assert }) => {
    for (const mark of [';', ',', '\t']) {
      const { headers, rows } = read(`Nom${mark}Prénom\nColin${mark}Émile\n`)
      assert.deepEqual(headers, ['Nom', 'Prénom'])
      assert.deepEqual(rows, [{ line: 2, values: ['Colin', 'Émile'] }])
    }
  })

  test('is not misled by the commas of an address', ({ assert }) => {
    const { headers } = read('Nom;Adresse, ville, pays\nColin;3 rue Haute, Lyon, France')
    assert.deepEqual(headers, ['Nom', 'Adresse, ville, pays'])
  })

  test('reads the files of Excel and of former software', ({ assert }) => {
    const text = 'Prénom;Ville\r\nZoé;Cœur-sur-Mer\r\n'
    const windows = Buffer.from(text.replace('œ', '\u009c'), 'latin1')
    const expected = [{ line: 2, values: ['Zoé', 'Cœur-sur-Mer'] }]
    assert.deepEqual(readCsv(windows).rows, expected)
    const marked = read(`\uFEFF${text}`)
    assert.deepEqual(marked.headers, ['Prénom', 'Ville'])
    assert.deepEqual(marked.rows, expected)
  })

  test('counts the lines as a text editor does', ({ assert }) => {
    const { rows } = read('Nom;Adresse\nColin;"3 rue ""Haute""\nLyon"\n;\n\nBoyer; Paris \n')
    assert.deepEqual(rows, [
      { line: 2, values: ['Colin', '3 rue "Haute"\nLyon'] },
      { line: 6, values: ['Boyer', 'Paris'] },
    ])
  })

  test('keeps a line of another length for the person to correct', ({ assert }) => {
    const { rows } = read('Nom;Prénom\nColin\nBoyer;Manon;x\nRey;Enzo;\n')
    assert.deepEqual(
      rows.map(({ line, values, isBroken }) => [line, values, !!isBroken]),
      [
        [2, ['Colin'], true],
        [3, ['Boyer', 'Manon', 'x'], true],
        [4, ['Rey', 'Enzo'], false],
      ]
    )
  })

  test('refuses what it cannot read', ({ assert }) => {
    const codeOf = (content: Buffer) => {
      try {
        readCsv(content)
        return null
      } catch (error) {
        return (error as { code?: string }).code
      }
    }
    const refused = (text: string) => codeOf(Buffer.from(text))
    assert.equal(refused(''), 'E_FILE_EMPTY')
    assert.equal(refused('Nom;Prénom\n'), 'E_FILE_EMPTY')
    assert.equal(refused('Nom;Prénom\n"Colin;Émile\n'), 'E_FILE_UNREADABLE')
    assert.equal(codeOf(Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 0, 1])), 'E_FILE_UNREADABLE')
    assert.equal(refused(`${'a;'.repeat(MAX_COLUMNS)}a\n1\n`), 'E_FILE_TOO_LONG')
    assert.equal(refused(`Nom\n${'a\n'.repeat(MAX_ROWS + 1)}`), 'E_FILE_TOO_LONG')
    assert.isNull(refused(`Nom\n${'a\n'.repeat(MAX_ROWS)}`))
  })
})
