import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import ImportFile from '#models/import_file'
import SchoolSettings from '#models/school_settings'
import SchoolYear from '#models/school_year'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import {
  FORBIDDEN,
  inLatin,
  OFFICIAL_NUMBERS,
  officialFiles,
  zip,
} from '#tests/helpers/official_files'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'

async function setup(client: ApiClient, source = 'official') {
  await createFamilies()
  const { browser } = await signInStaff(client, 'management')
  const { id: yearId } = await SchoolYear.query()
    .where('startsOn', '<=', '2026-10-01')
    .firstOrFail()
  const { id } = await dataOf(browser, 'POST', '/api/imports', { yearId, source })
  const url = `/api/imports/${id}`
  const send = async (content: Buffer, path = 'official-files') => {
    const response = await browser.upload('POST', `${url}/${path}`, 'file', content, 'a.xml')
    return response.body().error?.code ?? null
  }
  return { browser, url, send, read: () => dataOf(browser, 'GET', url) }
}

const everyFile = () => [
  { name: 'sts_emp_0699999Z_2026.xml', content: Buffer.from(officialFiles.sts()) },
  { name: 'Nomenclature.xml', content: inLatin(officialFiles.nomenclature()) },
  { name: 'Structures.xml', content: inLatin(officialFiles.structures()) },
  { name: 'ElevesSansAdresses.xml', content: inLatin(officialFiles.pupils()) },
  { name: 'ResponsablesAvecAdresses.xml', content: inLatin(officialFiles.guardians()) },
]

test.group('Official imports', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('take the files one by one, or all in an archive', async ({ client, assert }) => {
    const { send, read } = await setup(client)
    assert.isNull(await send(inLatin(officialFiles.pupils())))
    const first = await read()
    assert.deepEqual(first.missing, [
      'sts',
      'siecle_nomenclature',
      'siecle_structures',
      'siecle_guardians',
    ])
    assert.isNull(await send(zip(everyFile())))
    const { officialFiles: files, missing, source } = await read()
    assert.lengthOf(files, 5)
    assert.deepEqual([missing, source], [[], 'official'])
  })

  test('never write what Gadia does not read', async ({ client, assert }) => {
    const { send } = await setup(client)
    assert.isNull(await send(zip(everyFile())))
    const { rows: tables } = await db.rawQuery(
      `select table_name as name from information_schema.tables where table_schema = 'public'`
    )
    for (const { name } of tables) {
      const { rows } = await db.rawQuery(`select to_jsonb(t)::text as text from "${name}" t`)
      const files = name === 'import_files' ? await ImportFile.all() : []
      const texts = [
        ...rows.map(({ text }: { text: string }) => text),
        ...files.map(({ content }) => content.toString('utf8')),
      ].join('\n')
      for (const value of Object.values(FORBIDDEN)) assert.notInclude(texts, value, name)
      const kept = Object.values(OFFICIAL_NUMBERS).filter((value) => texts.includes(value))
      assert.lengthOf(kept, name === 'import_files' ? 3 : 0, name)
    }
  })

  test('refuse another school or another year', async ({ client, assert }) => {
    const { send, read } = await setup(client)
    assert.equal(await send(Buffer.from(officialFiles.sts({ year: '2025' }))), 'E_FILE_OTHER_YEAR')
    assert.isNull(await send(Buffer.from(officialFiles.sts())))
    const other = inLatin(officialFiles.pupils({ school: '0691111A' }))
    assert.equal(await send(other), 'E_FILE_OTHER_SCHOOL')
    const mixed = [{ name: 'a.xml', content: other }, ...everyFile().slice(1, 3)]
    assert.equal(await send(zip(mixed)), 'E_FILE_OTHER_SCHOOL')
    const { officialFiles: files } = await read()
    assert.lengthOf(files, 1)

    await SchoolSettings.create({ name: 'Lycée', officialCode: '0691111A' })
    assert.equal(await send(Buffer.from(officialFiles.sts())), 'E_FILE_OTHER_SCHOOL')
    assert.isNull(await send(Buffer.from(officialFiles.sts({ school: '0691111A' }))))
  })

  test('do not mix with CSV files', async ({ client, assert }) => {
    const { browser, url, send } = await setup(client)
    assert.equal(await send(Buffer.from('Nom;Prénom\nA;B\n'), 'files'), 'E_IMPORT_SOURCE')
    assert.equal(await codeOf(browser, 'POST', `${url}/check`), 'E_FILES_NOT_READY')
    await codeOf(browser, 'DELETE', url)
    const year = await SchoolYear.firstOrFail()
    const csv = await browser.send('POST', '/api/imports', {
      yearId: year.id,
    })
    const answer = await browser.upload(
      'POST',
      `/api/imports/${csv.body().data.id}/official-files`,
      'file',
      Buffer.from(officialFiles.sts()),
      'a.xml'
    )
    assert.equal(answer.body().error.code, 'E_IMPORT_SOURCE')
  })
})
