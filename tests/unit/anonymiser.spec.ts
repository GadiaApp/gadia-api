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
}

interface Tool {
  rules: Map<string, string>
  run(files: { bytes: Uint8Array }[]): Anonymous[]
  report(files: Anonymous[]): string
  unpack(bytes: Uint8Array): Promise<{ bytes: Uint8Array }[]>
  pack(files: Anonymous[]): Promise<Blob>
}

const page = readFileSync(new URL('../../tools/anonymiser.html', import.meta.url), 'utf8')
const [, core] = /<script id="core">([\s\S]*?)<\/script>/.exec(page)!
const tool: Tool = runInNewContext(`${core}\nAnonymiser`, {
  Blob,
  CompressionStream,
  crypto,
  DecompressionStream,
  TextDecoder,
  TextEncoder,
  Uint8Array,
})

const REAL = ['COLIN', 'Émile', 'FAURE', 'Hélène', 'BLANC', 'ROUX', 'Paule', 'PETIT', 'Nour']
const NUMBERS = [
  '0199000001',
  '"1204"',
  '>1204<',
  '5310',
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
    const secrets = [...REAL, ...NUMBERS, ...Object.values(FORBIDDEN)]
    for (const value of [...secrets, OFFICIAL_NUMBERS.pupil, OFFICIAL_NUMBERS.staff, 'Faure']) {
      assert.notInclude(text, value)
    }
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

  test('stops when a value cannot be replaced', ({ assert }) => {
    const text = officialFiles.sts().replace(OFFICIAL_NUMBERS.staff, '--')
    assert.throws(() => tool.run([{ bytes: Buffer.from(text) }]), /remplacée/)
  })

  test('cannot reach the network', ({ assert }) => {
    assert.include(page, "default-src 'none'")
    assert.notMatch(page, /https?:\/\/|fetch\(|XMLHttpRequest|WebSocket|sendBeacon|localStorage/)
  })
})
