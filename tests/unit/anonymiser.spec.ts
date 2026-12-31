import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { test } from '@japa/runner'
import { ROOTS, type Wanted } from '#services/import/official/closed_list'
import { readOfficialUpload } from '#services/import/official/official_drafts'
import { toSheets } from '#services/import/official/official_rows'
import { planImport } from '#services/import/planner'
import { schoolState } from '#tests/helpers/import_state'
import {
  FORBIDDEN,
  inLatin,
  OFFICIAL_NUMBERS,
  officialFiles,
  zip,
} from '#tests/helpers/official_files'

interface Anonymous {
  name: string
  content: Uint8Array
  labels: Set<string>
}

interface Tool {
  rules: Map<string, string>
  run(files: { bytes: Uint8Array }[]): Anonymous[]
  report(files: Anonymous[]): string
  unpack(bytes: Uint8Array): Promise<{ bytes: Uint8Array }[]>
  pack(files: Anonymous[]): Promise<Blob>
}

/**
 * The same numbers at each run: a real value that comes back by chance tells nobody anything, but it
 * would make these tests fail once in a while.
 */
let seed = 20_270_101
const steadyCrypto = {
  getRandomValues(box: Uint32Array) {
    for (let index = 0; index < box.length; index++) {
      seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0
      box[index] = seed
    }
    return box
  },
}

const page = readFileSync(new URL('../../tools/anonymiser.html', import.meta.url), 'utf8')
const [, core] = /<script id="core">([\s\S]*?)<\/script>/.exec(page)!
const tool: Tool = runInNewContext(`${core}\nAnonymiser`, {
  Blob,
  CompressionStream,
  crypto: steadyCrypto,
  DecompressionStream,
  TextDecoder,
  TextEncoder,
  Uint8Array,
})

/**
 * An invented name can contain a real one by chance, as "Nour" in "Nouran".
 */
const wholeWord = (name: string) => new RegExp(`(?<!\\p{L})${name}(?!\\p{L})`, 'u')

const REAL = ['COLIN', 'Émile', 'FAURE', 'Hélène', 'BLANC', 'ROUX', 'Paule', 'PETIT', 'Nour']
const NUMBERS = [
  '0199000001',
  '"1204"',
  '>1204<',
  '"5310"',
  '>5310<',
  '"501"',
  '0699999Y',
  '27/01/2011',
  '15/09',
]

const everyFile = () => [
  Buffer.from(
    officialFiles.sts({ school: '0699999Y' }).replace('Anglais LV2', 'Anglais Mme Faure')
  ),
  ...[officialFiles.nomenclature, officialFiles.structures, officialFiles.pupils].map((file) =>
    inLatin(file({ school: '0699999Y' }))
  ),
  inLatin(officialFiles.guardians({ school: '0699999Y' })),
]

const makeAnonymous = () => tool.run(everyFile().map((bytes) => ({ bytes })))
const textOf = (files: Anonymous[]) =>
  files.map(({ content }) => new TextDecoder().decode(content)).join('\n')

function listPaths(wanted: Wanted, parent: string): string[] {
  return Object.entries(wanted).flatMap(([name, rule]) => {
    if (name.startsWith('@')) return [`${parent}${name}`]
    return rule === true ? [`${parent}/${name}`] : listPaths(rule, name)
  })
}

test.group('Anonymiser', () => {
  test('leaves no real value', ({ assert }) => {
    const files = makeAnonymous()
    const text = `${textOf(files)}\n${tool.report(files)}`
    for (const name of [...REAL, 'Faure']) assert.notMatch(text, wholeWord(name))
    const secrets = [...NUMBERS, ...Object.values(FORBIDDEN)]
    for (const value of [...secrets, OFFICIAL_NUMBERS.pupil, OFFICIAL_NUMBERS.staff])
      assert.notInclude(text, value)
  })

  test('gives files that Gadia imports in the same way', async ({ assert }) => {
    const archive = await tool.pack(makeAnonymous())
    const upload = Buffer.from(await archive.arrayBuffer())
    const read = await readOfficialUpload({ name: 'a.zip', content: upload })
    const state = schoolState({ groups: [], people: [], enrolments: [], guardianships: [] })
    const count = (files: typeof read) => {
      const trees = files.map(({ name, ...file }) => ({ id: name, ...file }))
      const { items } = planImport(toSheets(trees), state, new Map())
      return items.map(({ action, subject, reason }) => `${action} ${subject} ${reason}`).sort()
    }
    const everything = everyFile().map((content, index) => ({ name: `${index}.xml`, content }))
    const original = await readOfficialUpload({ name: 'b.zip', content: zip(everything) })
    assert.deepEqual(count(read), count(original))
    assert.isNotEmpty(count(read))
  })

  test('has a rule for all that Gadia reads', ({ assert }) => {
    const paths = Object.values(ROOTS).flatMap(({ wanted }) => listPaths(wanted, ''))
    assert.isEmpty(paths.filter((path) => !tool.rules.has(path)))
  })

  test('empties what it does not know, and tells its name only', ({ assert }) => {
    const bytes = Buffer.from(
      officialFiles
        .sts()
        .replace('<SEXE>', '<SECRET NOTE="abc">def</SECRET><!-- ghi --><SEXE>')
        .replace('</STS_EDT>', '<![CDATA[jkl]]></STS_EDT>')
    )
    const files = tool.run([{ bytes }])
    assert.notMatch(textOf(files), /abc|def|ghi|jkl/)
    assert.include(textOf(files), '<SECRET NOTE=""/>')
    assert.include(tool.report(files), 'INDIVIDU/SECRET : 1')
    assert.notMatch(tool.report(files), /abc|ghi|jkl/)
  })

  test('invents other values each time', ({ assert }) => {
    assert.notEqual(textOf(makeAnonymous()), textOf(makeAnonymous()))
  })

  test('opens an archive', async ({ assert }) => {
    const files = everyFile().map((content, index) => ({ name: `${index}.XML`, content }))
    const note = { name: 'lisez-moi.txt', content: Buffer.from('x') }
    const found = await tool.unpack(new Uint8Array(zip([...files, note])))
    assert.lengthOf(found, 5)
    assert.lengthOf(tool.run(found), 5)
  })

  test('refuses {0}')
    .with([
      ['a document type', '<!DOCTYPE a><STS_EDT/>'],
      ['an unknown entity', '<STS_EDT>&secret;</STS_EDT>'],
      ['a file that is cut', '<STS_EDT><DONNEES>'],
      ['another file', '<AUTRE/>'],
    ])
    .run(({ assert }, [, text]) => {
      let message = ''
      try {
        tool.run([{ bytes: Buffer.from(text) }])
      } catch (error) {
        message = (error as Error).message
      }
      assert.match(message, /^Ce /)
    })

  test('keeps only the known words of a class or a group: {0}')
    .with([
      ['2ANG2', '2ANG2'],
      ['1STMG-LATIN 3', '1STMG-LATIN 3'],
      ['Seconde générale', 'Seconde générale'],
      ['LATFAURE', null],
      ['LAT_FAU', null],
      ['2 Li', null],
      ['Théâtre Mme Latin', null],
      ['Groupe Zébulon', null],
      ['GR 0612345678', null],
      ['LAT 06 12 34 56 78', null],
      ['LAT 27/01/2011', null],
      ['LAT 06  12 - 34, 56:78', null],
      ['LAT 27/01', null],
      ['ANG BLA', null],
      ['Théâtre Mme Rose Latin', null],
    ])
    .run(({ assert }, [label, expected]) => {
      const text = officialFiles
        .sts()
        .replaceAll('2ANG2', label!)
        .replace('Anglais LV2', label!)
        .replace('PAULE', 'LI')
      const [{ content, labels }] = tool.run([{ bytes: Buffer.from(text) }])
      const written = new TextDecoder().decode(content)
      const [, code, name] = /<GROUPE CODE="([^"]*)"><LIBELLE_LONG>([^<]*)</.exec(written) ?? []
      assert.equal(code, name)
      assert.include([...labels], code)
      if (expected) assert.equal(code, expected)
      else
        assert.notMatch(
          code,
          /faure|fau|\bli\b|mme latin|rose|latin$|zébulon|bla$|06\W*12\W*34\W*56\W*78|0612345678|27.01$|27.01.2011/i
        )
    })

  test('hides a name written in a subject, and does not learn it', ({ assert }) => {
    const text = officialFiles
      .sts()
      .replace('ANGLAIS LV2', 'SOUTIEN DUPONT')
      .replace('AGL1', 'LATFAURE')
      .replaceAll('2ANG2', 'GR DUPONT')
      .replace('Anglais LV2', 'LATFAURE')
    const written = textOf(tool.run([{ bytes: Buffer.from(text) }]))
    assert.notMatch(written, /dupont|faure/i)
    assert.include(written, 'SOUTIEN')
    assert.include(written, 'ANGLAIS LV1')
  })

  test('renames an element that could hold a name or a number', ({ assert }) => {
    const text = officialFiles
      .sts()
      .replace('TYPE="local"', 'TYPE="LEROY"')
      .replace(
        '<SEXE>',
        '<DUPONT_Jean TEL_0612345678="a"/><NOTE_FAURE TEL_06_12_34_56_78="a"/><SEXE>'
      )
    const files = tool.run([{ bytes: Buffer.from(text) }])
    assert.notMatch(`${textOf(files)}${tool.report(files)}`, /dupont|faure|0612345678|06_12|leroy/i)
  })

  test('gives the same code to a group in each file', ({ assert }) => {
    const files = everyFile().map((bytes) => {
      const encoding = bytes.includes('ISO-8859-15') ? 'latin1' : 'utf8'
      return {
        bytes: Buffer.from(bytes.toString(encoding).replaceAll('2ANG2', 'LATFAURE'), encoding),
      }
    })
    const made = tool.run(files)
    const [, code] = /<GROUPE CODE="([^"]*)"/.exec(textOf(made))!
    assert.notInclude(textOf(made), 'FAURE')
    assert.include(textOf(made), `<CODE_STRUCTURE>${code}</CODE_STRUCTURE>`)
  })

  test('never copies a text written in a phone, a number or a mark', ({ assert }) => {
    const text = officialFiles
      .guardians()
      .replace('0199000001', '01 98 76 54 32 bureau Zoé')
      .replace('<RESP_LEGAL>0<', '<RESP_LEGAL>tante Zoé<')
    const pupils = officialFiles.pupils().replace(OFFICIAL_NUMBERS.pupil, 'à demander Zoé 12')
    const made = tool.run([{ bytes: inLatin(text) }, { bytes: inLatin(pupils) }])
    assert.notMatch(textOf(made), /bureau|tante|demander|zoé|98 76/i)
    assert.include(tool.report(made), 'RESPONSABLE_ELEVE/RESP_LEGAL : 1')
    assert.notMatch(tool.report(made), /tante|zoé/i)
    const spaced = officialFiles.guardians().replace('0199000001', '01 98 76 54 32')
    const written = textOf(tool.run([{ bytes: inLatin(spaced) }]))
    assert.match(written, /<TEL_PORTABLE>0\d( \d\d){4}</)
  })

  test('cannot reach the network', ({ assert }) => {
    assert.include(page, "default-src 'none'")
    assert.notMatch(page, /https?:\/\/|fetch\(|XMLHttpRequest|WebSocket|sendBeacon|localStorage/)
  })
})
