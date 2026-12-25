import { test } from '@japa/runner'
import { findMistake, headerKey, IMPORT_KINDS, suggest, templateOf } from '#services/import/columns'
import { readCsv } from '#services/import/csv_reader'

test.group('Columns of an import', () => {
  test('recognize the pupils of a usual export', ({ assert }) => {
    const headers = ['NOM', 'PRENOM', 'Né(e) le', 'Division', 'Observations']
    assert.deepEqual(suggest(headers), {
      kind: 'pupils',
      columns: ['lastName', 'firstName', 'birthDate', 'className', null],
    })
  })

  test('never give the same field twice', ({ assert }) => {
    const { columns } = suggest(['Nom', 'Nom de famille', 'Prénom', 'Date de naissance'])
    assert.deepEqual(columns, ['lastName', null, 'firstName', 'birthDate'])
  })

  test('follow the last choice of the school', ({ assert }) => {
    const known = new Map([
      [headerKey('pupils', 'OBSERVATIONS'), 'phone'],
      [headerKey('pupils', 'division'), null],
      [headerKey('guardians', 'Prénom'), null],
    ])
    const headers = ['Nom', 'Prénom', 'Naissance', 'Division', 'Observations']
    assert.deepEqual(suggest(headers, 'pupils', known).columns, [
      'lastName',
      'firstName',
      'birthDate',
      null,
      'phone',
    ])
  })

  test('recognize each template, and can be read again', ({ assert }) => {
    for (const kind of IMPORT_KINDS) {
      const { headers, rows } = readCsv(Buffer.from(templateOf(kind)))
      const found = suggest(headers)
      assert.equal(found.kind, kind)
      assert.isTrue(found.columns.every((field) => field !== null))
      assert.isNull(findMistake(kind, found.columns))
      assert.isAbove(rows.length, 0)
      assert.isTrue(rows.every(({ isBroken }) => !isBroken))
    }
  })

  test('tell what is missing before the file is checked', ({ assert }) => {
    assert.deepEqual(findMistake('pupils', ['lastName', 'firstName', null]), {
      code: 'E_COLUMN_MISSING',
      fields: ['birthDate'],
    })
    assert.deepEqual(findMistake('pupils', ['lastName', 'firstName', 'birthDate', 'lastName']), {
      code: 'E_COLUMN_TWICE',
      fields: ['lastName'],
    })
    assert.deepEqual(findMistake('rooms', ['name', 'birthDate']), {
      code: 'E_COLUMN_UNKNOWN',
      fields: ['birthDate'],
    })
  })

  test('accept a pupil by number or by name for a guardian', ({ assert }) => {
    const names = ['lastName', 'firstName']
    assert.isNull(findMistake('guardians', [...names, 'pupilOrigin']))
    assert.isNull(
      findMistake('guardians', [...names, 'pupilLastName', 'pupilFirstName', 'pupilBirthDate'])
    )
    assert.equal(findMistake('guardians', [...names, 'pupilLastName'])?.code, 'E_COLUMN_MISSING')
  })
})
