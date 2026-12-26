import { randomUUID } from 'node:crypto'
import type { ApiClient } from '@japa/api-client'
import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import DataAccess from '#models/data_access'
import Import from '#models/import'
import SchoolYear from '#models/school_year'
import { IMPORT_KINDS } from '#services/import/columns'
import ImportPurgeService from '#services/import/import_purge_service'
import type { TestBrowser } from '#tests/helpers/browser'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import { lendRights } from '#tests/helpers/loans'
import { listAccesses } from '#tests/helpers/logs'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'

const PUPILS = 'NOM;PRENOM;Né(e) le;Division;Remarque\nColin;Émile;27/01/2011;2de B;Externe\n'
const MEGABYTE = 1024 * 1024

async function sendFile(
  browser: TestBrowser,
  id: string,
  content: string | Buffer,
  name = 'a.csv'
) {
  const url = `/api/imports/${id}/files`
  const response = await browser.upload('POST', url, 'file', Buffer.from(content), name)
  const { data, error } = response.body()
  return { file: data, code: error?.code ?? null }
}

async function refusalOf(browser: TestBrowser, id: string, content: string | Buffer = PUPILS) {
  const { code } = await sendFile(browser, id, content)
  return code
}

async function countFiles() {
  const files = await db.from('import_files').select('id')
  return files.length
}

async function setup(client: ApiClient) {
  const school = await createFamilies()
  const { person: manager, browser } = await signInStaff(client, 'management')
  const { id: yearId } = await SchoolYear.query()
    .where('startsOn', '<=', '2026-10-01')
    .firstOrFail()
  const { id } = await dataOf(browser, 'POST', '/api/imports', { yearId })
  return { ...school, manager, browser, yearId, id, url: `/api/imports/${id}` }
}

test.group('Imports | open', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('one at a time, for the whole school', async ({ client, assert }) => {
    const { browser, yearId, id, url, manager } = await setup(client)
    assert.equal(await codeOf(browser, 'POST', '/api/imports', { yearId }), 'E_IMPORT_OPEN')
    const { browser: colleague } = await signInStaff(client, 'management')
    assert.equal(await codeOf(colleague, 'POST', '/api/imports', { yearId }), 'E_IMPORT_OPEN')
    assert.containsSubset(await dataOf(colleague, 'GET', url), { id, yearId, state: 'draft' })

    assert.isNull(await codeOf(browser, 'DELETE', url))
    assert.isNull(await codeOf(colleague, 'POST', '/api/imports', { yearId }))
    const list = await dataOf(browser, 'GET', '/api/imports')
    assert.deepEqual(
      list.map(({ state }: { state: string }) => state),
      ['draft', 'cancelled']
    )
    assert.equal(list[1].author.id, manager.id)
  })

  test('only one, even when two people click together', async ({ client, assert }) => {
    const { browser, yearId, url } = await setup(client)
    await codeOf(browser, 'DELETE', url)
    const codes = await Promise.all(
      [1, 2, 3].map(() => codeOf(browser, 'POST', '/api/imports', { yearId }))
    )
    assert.sameMembers(codes, [null, 'E_IMPORT_OPEN', 'E_IMPORT_OPEN'])
  })

  test('tells its state without a line in the log', async ({ client, assert }) => {
    const { browser, url } = await setup(client)
    const countLines = async () => {
      const lines = await DataAccess.all()
      return lines.length
    }
    const before = await countLines()
    assert.deepEqual(await dataOf(browser, 'GET', `${url}/state`), {
      state: 'draft',
      failure: null,
    })
    assert.equal(await countLines(), before)
    const unknown = `/api/imports/${randomUUID()}/state`
    assert.equal(await codeOf(browser, 'GET', unknown), 'E_STRUCTURE_NOT_FOUND')
    const { browser: other } = await signInStaff(client, 'school_life')
    assert.equal(await codeOf(other, 'GET', `${url}/state`), 'E_RIGHT_MISSING')
  })

  test('not in a year that is over', async ({ client, assert }) => {
    const { browser, url } = await setup(client)
    await codeOf(browser, 'DELETE', url)
    const dates = { startsOn: '2020-09-01', endsOn: '2021-08-31' }
    const { id: yearId } = await SchoolYear.create({ name: '2020–2021', ...dates })
    assert.equal(await codeOf(browser, 'POST', '/api/imports', { yearId }), 'E_YEAR_OVER')
  })

  test('for the management, or whoever it lends the right to', async ({ client, assert }) => {
    const { martin, remi, manager, url, id } = await setup(client)
    const admin = await signInStaff(client, 'admin')
    const cpe = await signInStaff(client, 'school_life')
    const others = [admin.browser, cpe.browser, await signInAs(client, remi.id)]
    for (const browser of others) {
      assert.equal(await codeOf(browser, 'GET', url), 'E_RIGHT_MISSING')
      assert.equal(await refusalOf(browser, id), 'E_RIGHT_MISSING')
    }
    await lendRights(manager.id, martin.id, 'import.run')
    const teacher = await signInAs(client, martin.id)
    assert.isNull(await codeOf(teacher, 'GET', url))
    const lines = await listAccesses()
    assert.isTrue(
      lines.some(
        ({ action, lentBy, targetKind }: any) =>
          action === 'import.run' && lentBy === manager.id && targetKind === 'import'
      )
    )
  })
})

test.group('Imports | files', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('are recognized, with a few examples', async ({ client, assert }) => {
    const { browser, id, url } = await setup(client)
    const { file, code } = await sendFile(browser, id, PUPILS, 'élèves 2de.csv')
    assert.isNull(code)
    assert.containsSubset(file, { name: 'élèves 2de.csv', kind: 'pupils', rowCount: 1 })
    assert.isNull(file.mistake)
    assert.deepEqual(file.columns[2], {
      header: 'Né(e) le',
      examples: ['27/01/2011'],
      field: 'birthDate',
    })
    assert.isNull(file.columns[4].field)
    assert.deepInclude(file.fields, { field: 'birthDate', isRequired: true })
    const { files } = await dataOf(browser, 'GET', url)
    assert.deepEqual(files, [file])
  })

  test('are refused when nobody could read them', async ({ client, assert }) => {
    const { browser, id } = await setup(client)
    const refused = [
      ['', 'E_FILE_EMPTY'],
      ['Nom;Prénom\n', 'E_FILE_EMPTY'],
      [Buffer.from([80, 75, 3, 4, 0]), 'E_FILE_UNREADABLE'],
      [Buffer.alloc(5 * MEGABYTE + 1, 'a'), 'E_FILE_SIZE'],
    ] as const
    for (const [content, expected] of refused) {
      assert.equal(await refusalOf(browser, id, content as string), expected)
    }
    assert.equal(await codeOf(browser, 'POST', `/api/imports/${id}/files`, {}), 'E_FILE_EMPTY')
    assert.equal(await countFiles(), 0)
  })

  test('are ten at most', async ({ client, assert }) => {
    const { browser, id } = await setup(client)
    for (let count = 0; count < 10; count++) await sendFile(browser, id, PUPILS)
    assert.equal(await refusalOf(browser, id), 'E_TOO_MANY_FILES')
  })

  test('have columns that a person can correct', async ({ client, assert }) => {
    const { browser, id, url } = await setup(client)
    const { file } = await sendFile(browser, id, PUPILS)
    const columnsUrl = `${url}/files/${file.id}/columns`
    const choose = (kind: string, columns: (string | null)[]) =>
      dataOf(browser, 'PUT', columnsUrl, { kind, columns })

    const names = ['lastName', 'firstName']
    const missing = await choose('pupils', [...names, null, 'className', 'phone'])
    assert.deepEqual(missing.mistake, { code: 'E_COLUMN_MISSING', fields: ['birthDate'] })
    const twice = await choose('pupils', [...names, 'birthDate', 'lastName', null])
    assert.deepEqual(twice.mistake, { code: 'E_COLUMN_TWICE', fields: ['lastName'] })
    const right = await choose('pupils', [...names, 'birthDate', null, 'phone'])
    assert.isNull(right.mistake)

    for (const columns of [['lastName'], [...names, 'capacity', null, null]]) {
      const body = { kind: 'pupils', columns }
      assert.equal(await codeOf(browser, 'PUT', columnsUrl, body), 'E_COLUMN_UNKNOWN')
    }
  })

  test('are read as the school chose last time', async ({ client, assert }) => {
    const { browser, id, url } = await setup(client)
    const { file } = await sendFile(browser, id, PUPILS)
    const columns = ['lastName', 'firstName', 'birthDate', null, 'phone']
    await dataOf(browser, 'PUT', `${url}/files/${file.id}/columns`, { kind: 'pupils', columns })
    const again = await sendFile(browser, id, PUPILS)
    assert.deepEqual(
      again.file.columns.map(({ field }: { field: string }) => field),
      columns
    )
    const kept = JSON.stringify(await db.from('import_columns'))
    assert.notInclude(kept.toLowerCase(), 'remarque')
  })

  test('disappear at once when they are removed', async ({ client, assert }) => {
    const { browser, id, url } = await setup(client)
    const first = await sendFile(browser, id, PUPILS)
    await sendFile(browser, id, PUPILS)
    assert.isNull(await codeOf(browser, 'DELETE', `${url}/files/${first.file.id}`))
    assert.equal(await countFiles(), 1)
    assert.isNull(await codeOf(browser, 'DELETE', url))
    assert.equal(await countFiles(), 0)
    assert.equal(await refusalOf(browser, id), 'E_IMPORT_CLOSED')
    assert.equal(await codeOf(browser, 'DELETE', url), 'E_IMPORT_CLOSED')
  })

  test('belong to one import only', async ({ client, assert }) => {
    const { browser, id, url, yearId, manager } = await setup(client)
    const { file } = await sendFile(browser, id, PUPILS)
    const { id: other } = await Import.create({
      schoolYearId: yearId,
      authorId: manager.id,
      source: 'csv',
      state: 'cancelled',
      expiresAt: DateTime.now().plus({ days: 1 }),
    })
    const wrong = `/api/imports/${other}/files/${file.id}`
    assert.equal(await codeOf(browser, 'DELETE', wrong), 'E_IMPORT_CLOSED')
    const unknown = `${url}/files/${other}`
    assert.equal(await codeOf(browser, 'DELETE', unknown), 'E_STRUCTURE_NOT_FOUND')
    assert.equal(await countFiles(), 1)
  })

  test('are erased after seven days', async ({ client, assert }) => {
    const { browser, id, url, yearId } = await setup(client)
    await sendFile(browser, id, PUPILS)
    const { expiresAt } = await dataOf(browser, 'GET', url)
    const end = DateTime.fromISO(expiresAt)
    assert.approximately(end.diffNow('days').days, 7, 0.01)

    assert.equal(await new ImportPurgeService().run(end.minus({ minutes: 1 })), 0)
    assert.equal(await countFiles(), 1)
    assert.equal(await new ImportPurgeService().run(end), 1)
    assert.equal(await countFiles(), 0)
    const { state } = await dataOf(browser, 'GET', url)
    assert.equal(state, 'expired')
    assert.isNull(await codeOf(browser, 'POST', '/api/imports', { yearId }))
  })

  test('do not block a new import once they are too old', async ({ client, assert }) => {
    const { browser, id, yearId } = await setup(client)
    await sendFile(browser, id, PUPILS)
    await Import.query()
      .where({ id })
      .update({ expiresAt: DateTime.now().minus({ hours: 1 }) })
    assert.equal(await refusalOf(browser, id), 'E_IMPORT_CLOSED')
    assert.isNull(await codeOf(browser, 'POST', '/api/imports', { yearId }))
    assert.equal(await countFiles(), 0)
  })

  test('have a template each', async ({ client, assert }) => {
    const { browser } = await setup(client)
    for (const kind of IMPORT_KINDS) {
      const response = await browser.send('GET', `/api/import-templates/${kind}`)
      response.assertStatus(200)
      assert.match(response.headers()['content-type'], /^text\/csv; charset=utf-8/)
      assert.match(
        response.headers()['content-disposition'],
        /^attachment; filename="[a-z-]+\.csv"$/
      )
    }
    assert.isNotNull(await codeOf(browser, 'GET', '/api/import-templates/other'))
  })
})
