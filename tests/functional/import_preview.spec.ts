import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import db from '@adonisjs/lucid/services/db'
import testUtils from '@adonisjs/core/services/test_utils'
import CheckImportJob from '#jobs/check_import_job'
import Import from '#models/import'
import Person from '#models/person'
import SchoolYear from '#models/school_year'
import StaffRole from '#models/staff_role'
import type { TestBrowser } from '#tests/helpers/browser'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import { runJobs } from '#tests/helpers/jobs'
import { lendRights } from '#tests/helpers/loans'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'

const HEADERS = 'Nom;Prénom;Date de naissance;Classe'

async function setup(client: ApiClient) {
  const school = await createFamilies()
  const { person: manager, browser } = await signInStaff(client, 'management')
  return { ...school, manager, browser, ...(await openImport(browser)) }
}

async function openImport(browser: TestBrowser) {
  const { id: yearId } = await SchoolYear.query()
    .where('startsOn', '<=', '2026-10-01')
    .firstOrFail()
  const { id } = await dataOf(browser, 'POST', '/api/imports', { yearId })
  const url = `/api/imports/${id}`
  const send = (text: string) =>
    browser.upload('POST', `${url}/files`, 'file', Buffer.from(text), 'a.csv')
  const check = async () => {
    const code = await codeOf(browser, 'POST', `${url}/check`)
    const errors = await runJobs()
    return code ?? errors[0]?.message ?? null
  }
  const readItems = (filters = '') => dataOf(browser, 'GET', `${url}/items${filters}`)
  return { id, url, send, check, readItems }
}

test.group('Import preview', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('compares the files without writing in the school', async ({ client, assert }) => {
    const { browser, url, send, check, readItems, classB } = await setup(client)
    const people = await Person.all()
    await send(`${HEADERS}\nColin;Émile;27/01/2011;${classB.name}\nRey;Lou;;\n`)
    assert.isNull(await codeOf(browser, 'POST', `${url}/check`))
    const waiting = await dataOf(browser, 'GET', url)
    assert.equal(waiting.state, 'checking')
    assert.equal(await codeOf(browser, 'POST', `${url}/check`), 'E_IMPORT_BUSY')
    assert.deepEqual(await runJobs(), [])

    const { state, counts } = await dataOf(browser, 'GET', url)
    assert.equal(state, 'ready')
    assert.deepInclude(counts, { subject: 'pupil', action: 'add', count: 1 })
    assert.deepInclude(counts, { subject: 'pupil', action: 'error', count: 1 })
    const { total, items } = await readItems('?action=add')
    assert.equal(total, 1)
    assert.containsSubset(items[0], {
      label: 'Émile Colin',
      line: 2,
      values: { classRef: classB.id },
    })
    const errors = await readItems('?action=error')
    assert.containsSubset(errors.items, [{ reason: 'BIRTH_DATE_MISSING', line: 3 }])
    const after = await Person.all()
    assert.lengthOf(after, people.length)
    assert.isNull(await check())
  })

  test('knows the people, families and courses of the school', async ({ client, assert }) => {
    const { send, check, readItems, lea, marc, classB } = await setup(client)
    await Person.query().where({ id: lea.id }).update({ birthDate: '2011-05-04' })
    await send(`${HEADERS}\n${lea.lastName};${lea.firstName};04/05/2011;\n`)
    await send(
      `Nom;Prénom;Nom de l’élève;Prénom de l’élève;Naissance de l’élève;Accès\n` +
        `${marc.lastName};${marc.firstName};${lea.lastName};${lea.firstName};2011-05-04;Suivi\n`
    )
    await send(`Matière;Classe;Professeur;Durée\nAnglais;${classB.name};Claire Martin;3\n`)
    assert.isNull(await check())
    const { items } = await readItems()
    const own = items.filter(({ action }: any) => action !== 'absent')
    assert.isEmpty(
      own.filter(({ subject }: any) => ['pupil', 'guardian', 'link'].includes(subject))
    )
    assert.isEmpty(own.filter(({ action }: any) => action === 'error'))
  })

  test('needs files whose columns are known', async ({ client, assert }) => {
    const { send, check } = await setup(client)
    assert.equal(await check(), 'E_FILES_NOT_READY')
    await send('Nom;Prénom;Remarque\nColin;Émile;x\n')
    await send('A;B\n1;2\n')
    assert.equal(await check(), 'E_FILES_NOT_READY')
  })

  test('is thrown away as soon as a file changes', async ({ client, assert }) => {
    const { browser, url, send, check, readItems } = await setup(client)
    await send(`${HEADERS}\nColin;Émile;27/01/2011;\n`)
    await check()
    await send(`${HEADERS}\nRey;Lou;27/01/2011;\n`)
    const { state, counts } = await dataOf(browser, 'GET', url)
    assert.deepEqual([state, counts], ['draft', []])
    assert.deepEqual(await readItems(), { total: 0, items: [] })
    await check()
    assert.isNull(await codeOf(browser, 'DELETE', url))
    assert.isEmpty(await db.from('import_items'))
    assert.isEmpty(await db.from('import_files'))
  })

  test('stops when the import is given up meanwhile', async ({ client, assert }) => {
    const { browser, id, url, send } = await setup(client)
    await send(`${HEADERS}\nColin;Émile;27/01/2011;\n`)
    await codeOf(browser, 'POST', `${url}/check`)
    assert.isNull(await codeOf(browser, 'DELETE', url))
    assert.deepEqual(await runJobs(), [])
    const { state } = await Import.findOrFail(id)
    assert.equal(state, 'cancelled')
    assert.isEmpty(await db.from('import_items'))
  })

  test('can be asked again after a failure', async ({ client, assert }) => {
    const { browser, id, url, send, check } = await setup(client)
    await send(`${HEADERS}\nColin;Émile;27/01/2011;\n`)
    await codeOf(browser, 'POST', `${url}/check`)
    await db.from('queue_jobs').delete()
    const job = new CheckImportJob()
    job.$hydrate({ importId: id }, { jobId: 'x', name: 'CheckImportJob', attempt: 1 } as any)
    await job.failed(new Error('No memory'))
    assert.containsSubset(await dataOf(browser, 'GET', url), {
      state: 'draft',
      failure: 'CHECK_FAILED',
    })
    assert.isNull(await check())
    assert.containsSubset(await dataOf(browser, 'GET', url), { state: 'ready', failure: null })
  })

  test('refuses the classes of a teacher who borrows the right', async ({ client, assert }) => {
    const { martin, manager, browser, url, classB } = await setup(client)
    await codeOf(browser, 'DELETE', url)
    await lendRights(manager.id, martin.id, 'import.run')
    const { send, check, readItems } = await openImport(await signInAs(client, martin.id))
    await send(`${HEADERS}\nColin;Émile;27/01/2011;${classB.name}\n`)
    assert.isNull(await check())
    const { items } = await readItems('?action=error')
    assert.containsSubset(items, [{ reason: 'GROUP_CLOSED' }])
  })

  test('is only read by whoever asked for it', async ({ client, assert }) => {
    const { url, send, check, lea, marc } = await setup(client)
    await Person.query()
      .where({ id: lea.id })
      .update({ birthDate: '2011-05-04', phone: '0199000001' })
    await send(
      `Nom;Prénom;Date de naissance;Téléphone\n${lea.lastName};${lea.firstName};04/05/2011;0199000002\n`
    )
    assert.isNull(await check())
    await StaffRole.create({ personId: marc.id, role: 'management', startsOn: '2026-09-01' })
    const father = await signInAs(client, marc.id)
    assert.equal(await codeOf(father, 'GET', `${url}/items`), 'E_PREVIEW_OF_COLLEAGUE')

    assert.isNull(await codeOf(father, 'POST', `${url}/check`))
    assert.deepEqual(await runJobs(), [])
    const { items } = await dataOf(father, 'GET', `${url}/items`)
    assert.containsSubset(items, [{ action: 'note', reason: 'OWN_FAMILY' }])
    assert.notInclude(JSON.stringify(items), '0199000001')
  })

  test('hides the address of a pupil whose guardian hides it', async ({ client, assert }) => {
    const { send, check, readItems, lea, marc } = await setup(client)
    await Person.query()
      .where({ id: lea.id })
      .update({ birthDate: '2011-05-04', postalAddress: '1 rue Cachée' })
    await Person.query().where({ id: marc.id }).update({ isContactConfidential: true })
    await send(
      `Nom;Prénom;Date de naissance;Adresse\n${lea.lastName};${lea.firstName};04/05/2011;3 rue Haute\n`
    )
    assert.isNull(await check())
    const { items } = await readItems()
    assert.containsSubset(items, [{ action: 'note', reason: 'CONFIDENTIAL' }])
    assert.notInclude(JSON.stringify(items), 'Cachée')
  })

  test('reads a whole school in a few seconds', async ({ client, assert }) => {
    const { send, check, readItems, classB } = await setup(client)
    const letters = (index: number) =>
      [...String(index)].map((digit) => 'abcdefghij'[Number(digit)]).join('')
    const indexes = Array.from({ length: 1000 }, (_, index) => index)
    const pupils = indexes.map((i) => `Nom ${letters(i)};Lou;27/01/2011;${classB.name}`)
    const guardians = indexes.map((i) => `Nom ${letters(i)};Ana;Nom ${letters(i)};Lou;27/01/2011`)
    await send(`${HEADERS}\n${pupils.join('\n')}`)
    await send(
      `Nom;Prénom;Nom de l’élève;Prénom de l’élève;Naissance de l’élève\n${guardians.join('\n')}`
    )
    const start = performance.now()
    assert.isNull(await check())
    assert.isBelow(performance.now() - start, 5000)
    const { total, items } = await readItems('?action=add&page=2')
    assert.equal(total, 3000)
    assert.lengthOf(items, 50)
  }).timeout(20_000)
})
