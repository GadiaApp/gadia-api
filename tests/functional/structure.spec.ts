import { randomUUID } from 'node:crypto'
import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import type { TestBrowser } from '#tests/helpers/browser'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import { breakLog, listAccesses } from '#tests/helpers/logs'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'

const LISTS = ['levels', 'subjects', 'sites', 'room-types', 'rooms', 'years']

async function read(browser: TestBrowser, list: string) {
  const response = await browser.send('GET', `/api/${list}`)
  response.assertStatus(200)
  return response.body().data
}

async function create(browser: TestBrowser, list: string, body: object) {
  const response = await browser.send('POST', `/api/${list}`, body)
  response.assertStatus(200)
  return response.body().data
}

async function codeOf(answer: ReturnType<TestBrowser['send']>) {
  const response = await answer
  return response.body().error?.code ?? null
}

async function signInManager(client: ApiClient) {
  const { browser } = await signInStaff(client, 'management')
  return browser
}

async function readNames(browser: TestBrowser, list: string): Promise<string[]> {
  const rows = await read(browser, list)
  return rows.map(({ name }: { name: string }) => name)
}

async function createId(browser: TestBrowser, list: string, body: object): Promise<string> {
  const { id } = await create(browser, list, body)
  return id
}

test.group('Structure | rights', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('is read by all the staff, and by nobody else', async ({ client, assert }) => {
    const { martin, marc, lea } = await createFamilies()
    const readers = [await signInAs(client, martin.id)]
    for (const role of ['school_life', 'management', 'admin'] as const) {
      const { browser } = await signInStaff(client, role)
      readers.push(browser)
    }
    for (const list of LISTS) {
      for (const browser of readers) assert.isArray(await read(browser, list))
    }
    for (const { id } of [marc, lea]) {
      const browser = await signInAs(client, id)
      for (const list of LISTS) {
        assert.equal(await codeOf(browser.send('GET', `/api/${list}`)), 'E_RIGHT_MISSING')
      }
    }
  })

  test('is changed by the management and the administrator only', async ({ client, assert }) => {
    const { martin } = await createFamilies()
    const { browser: cpe } = await signInStaff(client, 'school_life')
    for (const browser of [await signInAs(client, martin.id), cpe]) {
      for (const list of LISTS) {
        const url = `/api/${list}`
        const answers = [browser.send('POST', url, {})]
        answers.push(browser.send('PATCH', `${url}/${randomUUID()}`, {}))
        answers.push(browser.send('DELETE', `${url}/${randomUUID()}`))
        for (const answer of answers) assert.equal(await codeOf(answer), 'E_RIGHT_MISSING')
      }
    }
    for (const role of ['management', 'admin'] as const) {
      const { browser } = await signInStaff(client, role)
      await create(browser, 'subjects', { name: `Matière ${role}` })
    }
  })

  test('logs the changes, not who reads a list of rooms', async ({ client, assert }) => {
    const { person, browser } = await signInStaff(client, 'management')
    for (const list of LISTS) await read(browser, list)
    assert.isEmpty(await listAccesses())

    const { id } = await create(browser, 'subjects', { name: 'Maths' })
    await browser.send('PATCH', `/api/subjects/${id}`, { name: 'Mathématiques' })
    const lines = await listAccesses()
    assert.lengthOf(lines, 2)
    for (const line of lines) {
      assert.equal(line.personId, person.id)
      assert.equal(line.action, 'structure.manage')
      assert.equal(line.targetKind, 'structure')
      assert.equal(line.targetId, id)
    }
  })

  test('tell apart a subject that nobody teaches', async ({ client, assert }) => {
    const { browser } = await signInStaff(client, 'management')
    await create(browser, 'subjects', { name: 'Conseil', isGeneric: true })
    await create(browser, 'subjects', { name: 'Latin' })
    const subjects = await read(browser, 'subjects')
    const kinds = new Map(subjects.map(({ name, isGeneric }: any) => [name, isGeneric]))
    assert.deepEqual([kinds.get('Conseil'), kinds.get('Latin')], [true, false])
  })

  test('changes nothing when the log cannot be written', async ({ client, assert, cleanup }) => {
    const browser = await signInManager(client)
    await breakLog('data_accesses', cleanup)
    const response = await browser.send('POST', '/api/subjects', { name: 'Maths' })
    response.assertStatus(500)
    assert.isEmpty(await read(browser, 'subjects'))
  })
})

test.group('Structure | subjects', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('are created, sorted and changed', async ({ client, assert }) => {
    const browser = await signInManager(client)
    const { id } = await create(browser, 'subjects', {
      name: '  Mathématiques ',
      shortName: 'Maths',
    })
    await create(browser, 'subjects', { name: 'Éducation physique et sportive', code: '100100' })
    const [sport, maths] = await read(browser, 'subjects')
    assert.deepEqual(maths, {
      id,
      name: 'Mathématiques',
      shortName: 'Maths',
      code: null,
      colour: 1,
      isActive: true,
      isElective: false,
      isGeneric: false,
      wholeId: null,
    })
    assert.equal(sport.shortName, 'Éducation physique e')
    assert.equal(sport.code, '100100')
    assert.equal(sport.colour, 2)

    const change = { shortName: 'Mathé', colour: 7, isActive: false }
    const response = await browser.send('PATCH', `/api/subjects/${id}`, change)
    response.assertStatus(200)
    const [, changed] = await read(browser, 'subjects')
    assert.deepInclude(changed, { name: 'Mathématiques', ...change })
  })

  test('refuse a name or a code already used', async ({ client, assert }) => {
    const browser = await signInManager(client)
    const { id } = await create(browser, 'subjects', { name: 'Anglais', code: '030201' })
    const twin = browser.send('POST', '/api/subjects', { name: 'ANGLAIS' })
    assert.equal(await codeOf(twin), 'E_NAME_TAKEN')
    const other = await create(browser, 'subjects', { name: 'Espagnol' })
    const renamed = browser.send('PATCH', `/api/subjects/${other.id}`, { name: 'anglais' })
    assert.equal(await codeOf(renamed), 'E_NAME_TAKEN')
    const coded = browser.send('POST', '/api/subjects', { name: 'LV1', code: '030201' })
    assert.equal(await codeOf(coded), 'E_CODE_TAKEN')
    const same = await browser.send('PATCH', `/api/subjects/${id}`, { name: 'anglais' })
    same.assertStatus(200)
  })

  test('refuse unreadable values, and unknown ones', async ({ client, assert }) => {
    const browser = await signInManager(client)
    for (const wrong of [
      {},
      { name: ' ' },
      { name: 'a'.repeat(101) },
      { name: 'X', colour: 0 },
      { name: 'X', colour: 15 },
      { name: 'X', colour: 1.5 },
      { name: 'X', shortName: 'a'.repeat(21) },
    ]) {
      const response = await browser.send('POST', '/api/subjects', wrong)
      response.assertStatus(422)
    }
    for (const method of ['PATCH', 'DELETE'] as const) {
      const body = method === 'PATCH' ? { name: 'X' } : undefined
      const unknown = await browser.send(method, `/api/subjects/${randomUUID()}`, body)
      unknown.assertStatus(404)
      const invented = await browser.send(method, '/api/subjects/first', body)
      invented.assertStatus(422)
    }
    assert.isEmpty(await read(browser, 'subjects'))
  })

  test('ignore an empty value in place of a required one', async ({ client, assert }) => {
    const browser = await signInManager(client)
    const id = await createId(browser, 'subjects', { name: 'Latin' })
    const empty = { name: null, shortName: null, colour: null, isActive: null }
    const response = await browser.send('PATCH', `/api/subjects/${id}`, empty)
    response.assertStatus(200)
    const [subject] = await read(browser, 'subjects')
    assert.deepInclude(subject, { name: 'Latin', shortName: 'Latin', colour: 1, isActive: true })
  })

  test('leave when nothing uses them', async ({ client, assert }) => {
    const browser = await signInManager(client)
    const { id } = await create(browser, 'subjects', { name: 'Latin' })
    const response = await browser.send('DELETE', `/api/subjects/${id}`)
    response.assertStatus(200)
    assert.isEmpty(await read(browser, 'subjects'))
  })
})

test.group('Structure | levels', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('keep the order chosen by the school', async ({ client, assert }) => {
    const browser = await signInManager(client)
    const ids: string[] = []
    for (const name of ['Terminale', 'Seconde', 'Première']) {
      ids.push(await createId(browser, 'levels', { name }))
    }
    const names = () => readNames(browser, 'levels')
    assert.deepEqual(await names(), ['Terminale', 'Seconde', 'Première'])

    const [last, first, second] = ids
    const sorted = await browser.send('PUT', '/api/levels/order', { ids: [first, second, last] })
    sorted.assertStatus(200)
    assert.deepEqual(await names(), ['Seconde', 'Première', 'Terminale'])

    for (const wrong of [
      [first, second],
      [first, second, randomUUID()],
      [first, second, last, randomUUID()],
    ]) {
      const answer = browser.send('PUT', '/api/levels/order', { ids: wrong })
      assert.equal(await codeOf(answer), 'E_CHANGED_MEANWHILE')
    }
    const twice = await browser.send('PUT', '/api/levels/order', { ids: [first, first, last] })
    twice.assertStatus(422)
    assert.deepEqual(await names(), ['Seconde', 'Première', 'Terminale'])
  })

  test('stay while a class uses them', async ({ client, assert }) => {
    const { classB } = await createFamilies()
    const browser = await signInManager(client)
    const url = `/api/levels/${classB.levelId}`
    assert.equal(await codeOf(browser.send('DELETE', url)), 'E_IN_USE')
    const renamed = await browser.send('PATCH', url, { name: '2de' })
    renamed.assertStatus(200)
    assert.include(await readNames(browser, 'levels'), '2de')
  })
})

test.group('Structure | rooms', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('come with a site when the school has none', async ({ client, assert }) => {
    const browser = await signInManager(client)
    const names = ['B201', 'B202', 'B10']
    const created = await create(browser, 'rooms', { names, capacity: 35 })
    assert.sameMembers(
      created.map(({ name }: any) => name),
      names
    )
    const sites = await read(browser, 'sites')
    assert.lengthOf(sites, 1)
    assert.equal(sites[0].name, 'Site principal')
    const rooms = await read(browser, 'rooms')
    assert.deepEqual(
      rooms.map(({ name }: any) => name),
      ['B10', 'B201', 'B202']
    )
    assert.deepInclude(rooms[0], {
      siteId: sites[0].id,
      capacity: 35,
      typeIds: [],
      isActive: true,
    })

    await create(browser, 'rooms', { names: ['CDI'] })
    assert.lengthOf(await read(browser, 'sites'), 1)
    await create(browser, 'sites', { name: 'Annexe', address: '1 rue des Exemples' })
    const unclear = browser.send('POST', '/api/rooms', { names: ['Gymnase'] })
    assert.equal(await codeOf(unclear), 'E_SITE_REQUIRED')
  })

  test('have types, a site and a capacity that change', async ({ client, assert }) => {
    const browser = await signInManager(client)
    const site = await create(browser, 'sites', { name: 'Annexe' })
    const typeIds: string[] = []
    for (const name of ['Salle de cours', 'Informatique', 'Sciences']) {
      typeIds.push(await createId(browser, 'room-types', { name }))
    }
    const [lesson, computers, science] = typeIds
    const room = { names: ['A112'], siteId: site.id, typeIds: [lesson, computers] }
    const [{ id }] = await create(browser, 'rooms', room)
    const readRoom = async () => {
      const [first] = await read(browser, 'rooms')
      return first
    }
    const before = await readRoom()
    assert.sameMembers(before.typeIds, [lesson, computers])
    assert.isNull(before.capacity)

    const change = { typeIds: [science], capacity: 24, isActive: false, name: 'Labo 3' }
    const response = await browser.send('PATCH', `/api/rooms/${id}`, change)
    response.assertStatus(200)
    assert.deepInclude(await readRoom(), { ...change, siteId: site.id })
    await browser.send('PATCH', `/api/rooms/${id}`, { capacity: null })
    assert.deepInclude(await readRoom(), { typeIds: [science], capacity: null })

    for (const url of [`/api/sites/${site.id}`, `/api/room-types/${science}`]) {
      assert.equal(await codeOf(browser.send('DELETE', url)), 'E_IN_USE')
    }
    const removed = await browser.send('DELETE', `/api/rooms/${id}`)
    removed.assertStatus(200)
    for (const url of [`/api/sites/${site.id}`, `/api/room-types/${science}`]) {
      const answer = await browser.send('DELETE', url)
      answer.assertStatus(200)
    }
  })

  test('are all created, or none', async ({ client, assert }) => {
    const browser = await signInManager(client)
    await create(browser, 'rooms', { names: ['B205'] })
    const crossing = browser.send('POST', '/api/rooms', { names: ['B204', 'b205', 'B206'] })
    assert.equal(await codeOf(crossing), 'E_NAME_TAKEN')
    const unknown = { names: ['B207'], typeIds: [randomUUID()] }
    assert.equal(await codeOf(browser.send('POST', '/api/rooms', unknown)), 'E_REFERENCE_NOT_FOUND')
    const nowhere = { names: ['B207'], siteId: randomUUID() }
    assert.equal(await codeOf(browser.send('POST', '/api/rooms', nowhere)), 'E_REFERENCE_NOT_FOUND')
    for (const wrong of [
      { names: [] },
      { names: Array.from({ length: 101 }, (_, index) => `R${index}`) },
      { names: ['X'], capacity: 0 },
      { names: ['X'], capacity: 10_001 },
    ]) {
      const response = await browser.send('POST', '/api/rooms', wrong)
      response.assertStatus(422)
    }
    assert.lengthOf(await read(browser, 'rooms'), 1)
  })

  test('share the first site when two people start together', async ({ client, assert }) => {
    const browser = await signInManager(client)
    const answers = await Promise.all(
      ['A1', 'A2', 'A3'].map((name) => browser.send('POST', '/api/rooms', { names: [name] }))
    )
    for (const answer of answers) answer.assertStatus(200)
    assert.lengthOf(await read(browser, 'sites'), 1)
  })
})
