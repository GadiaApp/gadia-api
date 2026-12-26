import { test } from '@japa/runner'
import { unzip } from '#services/import/official/archive'
import { readOfficialFile } from '#services/import/official/official_file'
import { findAll, textOf } from '#services/import/official/xml_reader'
import { FORBIDDEN, inLatin, officialFiles, zip } from '#tests/helpers/official_files'

const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error) => error.code
  )

async function listNames(content: Buffer) {
  const names: string[] = []
  for await (const { name } of unzip({ name: 'a.zip', content })) names.push(name)
  return names
}

test.group('Official files | content', () => {
  test('recognizes each file by its content', async ({ assert }) => {
    const { sts, nomenclature, structures, pupils, guardians } = officialFiles
    const contents = [
      Buffer.from(sts()),
      ...[nomenclature(), structures(), pupils(), guardians()].map(inLatin),
    ]
    const read = await Promise.all(contents.map(readOfficialFile))
    assert.deepEqual(
      read.map(({ kind, schoolCode, year, count }) => [kind, schoolCode, year, count]),
      [
        ['sts', '0699999Z', 2026, 1],
        ['siecle_nomenclature', '0699999Z', 2026, 1],
        ['siecle_structures', '0699999Z', 2026, 1],
        ['siecle_pupils', '0699999Z', 2026, 2],
        ['siecle_guardians', '0699999Z', 2026, 2],
      ]
    )
  })

  test('reads accents, attributes and texts', async ({ assert }) => {
    const { root } = await readOfficialFile(inLatin(officialFiles.pupils()))
    const [pupil] = findAll(root, 'DONNEES', 'ELEVES', 'ELEVE')
    assert.deepEqual(
      ['@ELEVE_ID', 'PRENOM', 'DATE_NAISS'].map((name) => textOf(pupil, name)),
      ['1204', 'Émile', '27/01/2011']
    )
  })

  test('keeps nothing outside the closed list', async ({ assert }) => {
    for (const write of Object.values(officialFiles)) {
      const { root } = await readOfficialFile(inLatin(write().replace('UTF-8', 'ISO-8859-1')))
      const kept = JSON.stringify(root)
      for (const value of Object.values(FORBIDDEN)) assert.notInclude(kept, value)
      assert.notInclude(kept, 'ELENOET')
    }
  })

  test('refuses a dangerous or damaged file: {0}')
    .with([
      ['a document type', '<!DOCTYPE a [<!ENTITY b "c">]><STS_EDT/>', 'E_FILE_UNREADABLE'],
      ['an unknown entity', '<STS_EDT><PARAMETRES>&b;</PARAMETRES></STS_EDT>', 'E_FILE_UNREADABLE'],
      ['a file cut short', officialFiles.sts().slice(0, 600), 'E_FILE_UNREADABLE'],
      ['endless elements', `<STS_EDT>${'<A>'.repeat(50)}`, 'E_FILE_UNREADABLE'],
      ['another XML file', '<html><body/></html>', 'E_FILE_UNKNOWN'],
      ['the name of a method', '<constructor/>', 'E_FILE_UNKNOWN'],
      ['a file without XML', 'Nom;Prénom', 'E_FILE_UNREADABLE'],
      ['no school', officialFiles.sts({ school: '' }), 'E_FILE_NO_ORIGIN'],
      ['no year', officialFiles.sts({ year: '' }), 'E_FILE_NO_ORIGIN'],
      ['another encoding', '<?xml version="1.0" encoding="UTF-7"?><STS_EDT/>', 'E_FILE_UNREADABLE'],
      ['no class', officialFiles.sts().replace(/<DIVISION .*<\/DIVISION>/s, ''), 'E_FILE_EMPTY'],
    ])
    .run(async ({ assert }, [, text, code]) => {
      assert.equal(await codeOf(readOfficialFile(Buffer.from(text))), code)
    })

  test('reads a large school without blocking the others', async ({ assert }) => {
    const [before, after] = officialFiles.pupils().split('<ELEVES>')
    const [pupil, end] = after.split('</ELEVES>')
    const many = pupil.repeat(10_000)
    let turns = 0
    const timer = setInterval(() => turns++, 1)
    const start = performance.now()
    const { count } = await readOfficialFile(inLatin(`${before}<ELEVES>${many}</ELEVES>${end}`))
    clearInterval(timer)
    assert.equal(count, 20_000)
    assert.isBelow(performance.now() - start, 5000)
    assert.isAbove(turns, 5)
  }).timeout(10_000)
})

test.group('Official files | archive', () => {
  const content = Buffer.from(officialFiles.sts())

  test('opens the XML files, whatever their folder', async ({ assert }) => {
    const archive = zip([
      { name: 'export/sts.xml', content },
      { name: 'lisez-moi.txt', content: Buffer.from('x') },
      { name: 'ELEVES.XML', content },
    ])
    assert.deepEqual(await listNames(archive), ['sts.xml', 'ELEVES.XML'])
  })

  test('refuses a trapped archive: {0}')
    .with([
      ['one inside another', zip([{ name: 'a.zip', content }]), 'E_FILE_UNKNOWN'],
      ['nothing useful', zip([{ name: 'a.txt', content }]), 'E_FILE_UNKNOWN'],
      ['a path outside', zip([{ name: '../a.xml', content }]), 'E_FILE_UNREADABLE'],
      ['a cut archive', zip([{ name: 'a.xml', content }]).subarray(0, 80), 'E_FILE_UNREADABLE'],
      ['a false size', zip([{ name: 'a.xml', content, declared: 10 }]), 'E_FILE_UNREADABLE'],
      [
        'too many files',
        zip(Array.from({ length: 21 }, (_, index) => ({ name: `${index}.xml`, content }))),
        'E_TOO_MANY_FILES',
      ],
      [
        'too much once open',
        zip([{ name: 'a.xml', content: Buffer.alloc(61 * 1024 * 1024) }]),
        'E_FILE_SIZE',
      ],
    ] as const)
    .run(async ({ assert }, [, archive, code]) => {
      assert.equal(await codeOf(listNames(archive as Buffer)), code)
    })
})
