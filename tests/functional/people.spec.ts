import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import type { TestBrowser } from '#tests/helpers/browser'
import { addGuardian, createFamilies, signInStaff } from '#tests/helpers/family'
import { listAccesses } from '#tests/helpers/logs'
import { createPerson } from '#tests/helpers/people'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'

async function search(browser: TestBrowser, typed: string, page = 1) {
  const query = new URLSearchParams({ search: typed, page: String(page) })
  const response = await browser.send('GET', `/api/people?${query}`)
  const { data } = response.body()
  return data.people.map(
    ({ firstName, lastName }: Record<string, string>) => `${firstName} ${lastName}`
  )
}

async function setup(client: ApiClient) {
  const school = await createFamilies()
  const levelIds = [school.classB.levelId!]
  return {
    ...school,
    admin: await signInStaff(client, 'admin'),
    manager: await signInStaff(client, 'management'),
    cpe: await signInStaff(client, 'school_life', levelIds),
  }
}

test.group('People | search', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('ignores accents, capitals and the order of the words', async ({ client, assert }) => {
    const { manager } = await setup(client)
    for (const typed of ['lea', 'LÉA', 'martin lea', ' Léa  Mart ']) {
      assert.deepEqual(await search(manager.browser, typed), ['Léa Martin'], typed)
    }
    assert.deepEqual(await search(manager.browser, 'remi'), ['Rémi Roussel'])
  })

  test('finds the usage name and ligatures', async ({ client, assert }) => {
    const { manager, lea } = await setup(client)
    await lea.merge({ usageName: 'Lecœur' }).save()
    assert.deepEqual(await search(manager.browser, 'lecoeur'), ['Léa Lecœur'])
    assert.deepEqual(await search(manager.browser, 'LECŒUR'), ['Léa Lecœur'])
    assert.deepEqual(await search(manager.browser, 'lea martin'), ['Léa Lecœur'])
  })

  test('takes the signs of a query literally', async ({ client, assert }) => {
    const { manager, lea } = await setup(client)
    for (const typed of ['%%', '__', '\\\\', "' or", 'l_a', '\u0000%']) {
      assert.deepEqual(await search(manager.browser, typed), [], typed)
    }
    await lea.merge({ usageName: 'a%b_c' }).save()
    assert.deepEqual(await search(manager.browser, '%b_'), ['Léa a%b_c'])
  })

  test('shows only those that each one manages', async ({ client, assert }) => {
    const { admin, manager, cpe } = await setup(client)
    const families = ['Marc Martin', 'Paul Martin', 'Léa Martin', 'Claire Martin']
    assert.sameMembers(await search(manager.browser, 'martin'), families)
    assert.sameMembers(await search(admin.browser, 'martin'), families)
    const inSeconde = ['Marc Martin', 'Léa Martin', 'Claire Martin']
    assert.sameMembers(await search(cpe.browser, 'martin'), inSeconde)

    await createPerson('Zoé', 'Sanslien')
    for (const typed of ['petit', 'staff', 'sanslien']) {
      assert.isNotEmpty(await search(admin.browser, typed), typed)
      assert.isEmpty(await search(manager.browser, typed), typed)
      assert.isEmpty(await search(cpe.browser, typed), typed)
    }
  })

  test('gives roles and account, never a contact detail', async ({ client, assert }) => {
    const { admin, martin } = await setup(client)
    await martin.merge({ phone: '0600000000', contactEmail: 'claire@example.org' }).save()
    const response = await admin.browser.send('GET', '/api/people?search=claire')
    const { total, people } = response.body().data
    assert.equal(total, 1)
    const identity = ['id', 'firstName', 'lastName', 'roles', 'account']
    const details = ['classes', 'functions', 'subjects', 'guardians', 'children']
    assert.sameMembers(Object.keys(people[0]), [...identity, ...details])
    assert.sameMembers(people[0].roles, ['teacher', 'guardian'])
    assert.isNull(people[0].account)
  })

  test('gives 50 people by page, in a stable order', async ({ client, assert }) => {
    const { manager, paul } = await setup(client)
    for (let number = 0; number < 52; number++) {
      const { id } = await createPerson('Jean', 'Dupont')
      await addGuardian({ id } as typeof paul, paul)
    }
    const read = async (page: number) => {
      const response = await manager.browser.send('GET', `/api/people?search=dupont&page=${page}`)
      return response.body().data
    }
    const [first, second, third] = [await read(1), await read(2), await read(3)]
    assert.equal(first.total, 52)
    assert.deepEqual(
      [first, second, third].map(({ people }) => people.length),
      [50, 2, 0]
    )
    const ids = [...first.people, ...second.people].map(({ id }) => id)
    assert.equal(new Set(ids).size, 52)
  })

  test('refuses one letter, and people without the right', async ({ client, assert }) => {
    const { manager, martin } = await setup(client)
    const short = await manager.browser.send('GET', '/api/people?search=a')
    assert.equal(short.status(), 422)
    const teacher = await signInAs(client, martin.id)
    const refused = await teacher.send('GET', '/api/people?search=lea')
    assert.equal(refused.status(), 403)
  })
})

test.group('People | record', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  async function read(browser: TestBrowser, id: string) {
    const response = await browser.send('GET', `/api/people/${id}`)
    const { data, error } = response.body()
    if (error) return error.code
    return data.record ? 'record' : 'name'
  }

  test('shows the contact details to those who can change them', async ({ client, assert }) => {
    const { admin, manager, cpe, ...school } = await setup(client)
    const { lea, paul, remi, substitute } = school
    const readers = { admin, manager, cpe }
    const results: Record<string, string[]> = {}
    for (const [name, { browser }] of Object.entries(readers)) {
      results[name] = []
      for (const { id } of [lea, paul, remi, substitute]) {
        results[name].push(await read(browser, id))
      }
    }
    assert.deepEqual(results, {
      admin: ['name', 'name', 'name', 'record'],
      manager: ['record', 'record', 'record', 'E_PERSON_NOT_FOUND'],
      cpe: ['record', 'E_PERSON_NOT_FOUND', 'record', 'E_PERSON_NOT_FOUND'],
    })
  })

  test('keeps the last name apart from the usage name', async ({ client, assert }) => {
    const { manager, lea } = await setup(client)
    const { lastName } = lea
    await lea.merge({ usageName: 'Lecœur' }).save()
    const response = await manager.browser.send('GET', `/api/people/${lea.id}`)
    const { data } = response.body()
    assert.equal(data.lastName, 'Lecœur')
    assert.containsSubset(data.record, { firstName: 'Léa', lastName, usageName: 'Lecœur' })
  })

  test('hides those of the own family', async ({ client, assert }) => {
    const { manager, lea, paul, marc, martin, remi } = await setup(client)
    await addGuardian(manager.person, paul, 'none')
    for (const { id } of [paul, lea, marc, martin]) {
      assert.equal(await read(manager.browser, id), 'name')
    }
    assert.equal(await read(manager.browser, remi.id), 'record')
  })

  test('logs who read whom, and the refusals', async ({ client, assert }) => {
    const { cpe, lea, paul } = await setup(client)
    await read(cpe.browser, lea.id)
    await read(cpe.browser, paul.id)
    const lines = await listAccesses()
    assert.sameDeepMembers(
      lines.map(({ action, targetId, isRefused }) => ({ action, targetId, isRefused })),
      [
        { action: 'family_account.manage', targetId: lea.id, isRefused: false },
        { action: 'person.update', targetId: lea.id, isRefused: false },
        { action: 'family_account.manage', targetId: paul.id, isRefused: true },
      ]
    )
  })
})
