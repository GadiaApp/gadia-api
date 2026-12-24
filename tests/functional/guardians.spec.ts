import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Account from '#models/account'
import Guardianship from '#models/guardianship'
import Person from '#models/person'
import StaffRole from '#models/staff_role'
import Teaching from '#models/teaching'
import type { TestBrowser } from '#tests/helpers/browser'
import { addGuardian, createFamilies, signInStaff } from '#tests/helpers/family'
import { listEvents, listKinds } from '#tests/helpers/logs'
import { createPerson } from '#tests/helpers/people'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'

const TODAY = '2026-10-01'
const NEW = { firstName: 'Anne', lastName: 'Roussel', phone: '0600000000' }

async function setup(client: ApiClient) {
  const school = await createFamilies()
  return {
    ...school,
    admin: await signInStaff(client, 'admin'),
    manager: await signInStaff(client, 'management'),
    cpe: await signInStaff(client, 'school_life', [school.classB.levelId!]),
  }
}

type Method = Parameters<TestBrowser['send']>[0]

async function send(browser: TestBrowser, method: Method, url: string, body: object) {
  const response = await browser.send(method, url, body)
  const { error } = response.body()
  return error ? error.code : 'done'
}

const add = (browser: TestBrowser, pupil: Person, body: object) =>
  send(browser, 'POST', `/api/pupils/${pupil.id}/guardians`, {
    access: 'full',
    from: TODAY,
    ...body,
  })

const setAccess = (browser: TestBrowser, pupil: Person, guardian: Person, body: object) =>
  send(browser, 'PUT', `/api/pupils/${pupil.id}/guardians/${guardian.id}`, {
    from: TODAY,
    ...body,
  })

const edit = (browser: TestBrowser, person: Person, body: object) =>
  send(browser, 'PATCH', `/api/people/${person.id}`, body)

const editStaff = (browser: TestBrowser, person: Person, body: object) =>
  send(browser, 'PATCH', `/api/staff/people/${person.id}`, body)

test.group('Guardians', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('are created with their link', async ({ client, assert }) => {
    const { cpe, pupilOfMartin } = await setup(client)
    assert.equal(await add(cpe.browser, pupilOfMartin, { person: NEW }), 'done')
    const anne = await Person.query().where('firstName', 'Anne').preload('wards').firstOrFail()
    assert.equal(anne.phone, NEW.phone)
    assert.deepEqual(
      anne.wards.map(({ pupilId, access, startsOn }) => ({ pupilId, access, startsOn })),
      [{ pupilId: pupilOfMartin.id, access: 'full', startsOn: TODAY }]
    )
    assert.deepInclude(await listEvents(), {
      kind: 'guardian_access_changed',
      personId: anne.id,
      actorId: cpe.person.id,
    })
  })

  test('are not created when the link is refused', async ({ client, assert }) => {
    const { cpe, manager, admin, paul, lea } = await setup(client)
    const people = async () => {
      const all = await Person.all()
      return all.length
    }
    const before = await people()
    assert.equal(await add(cpe.browser, paul, { person: NEW }), 'E_PERSON_NOT_FOUND')
    assert.equal(await add(admin.browser, lea, { person: NEW }), 'E_RIGHT_MISSING')
    const yesterday = { person: NEW, from: '2026-09-30' }
    assert.equal(await add(manager.browser, lea, yesterday), 'E_LINK_DATES')
    await addGuardian(manager.person, lea)
    assert.equal(await add(manager.browser, lea, { person: NEW }), 'E_OWN_FAMILY')
    assert.equal(await people(), before)
  })

  test('keep one person and one account for two children', async ({ client, assert }) => {
    const { manager, remi, lea } = await setup(client)
    await signInAs(client, remi.id)
    assert.equal(await add(manager.browser, lea, { personId: remi.id }), 'done')
    const links = await Guardianship.query().where('guardianId', remi.id)
    assert.lengthOf(links, 2)
    assert.lengthOf(await Account.query().where('personId', remi.id), 1)
    assert.equal(await add(manager.browser, lea, { personId: remi.id }), 'E_LINK_OVERLAP')
  })

  test('must be people that the search shows', async ({ client, assert }) => {
    const { cpe, lea, paul, substitute, classmateOfPaul } = await setup(client)
    const other = await createPerson('Olga', 'Vidal')
    await addGuardian(other, classmateOfPaul)
    const former = await createPerson('Zoé', 'Sanslien')
    const teacher = await createPerson('Yann', 'Petit')
    const teaching = await Teaching.query().where('teacherId', substitute.id).firstOrFail()
    const { groupId, subject } = teaching
    await Teaching.create({ groupId, subject, teacherId: teacher.id, startsOn: TODAY })

    for (const person of [other, former, paul, teacher]) {
      assert.equal(await add(cpe.browser, lea, { personId: person.id }), 'E_PERSON_NOT_FOUND')
    }
    await StaffRole.create({ personId: cpe.person.id, role: 'admin', startsOn: TODAY })
    assert.equal(await add(cpe.browser, lea, { personId: teacher.id }), 'done')
  })

  test('need one person, not two or none', async ({ client, assert }) => {
    const { manager, lea, remi } = await setup(client)
    assert.equal(await add(manager.browser, lea, {}), 'E_PERSON_CHOICE')
    const both = { personId: remi.id, person: NEW }
    assert.equal(await add(manager.browser, lea, both), 'E_PERSON_CHOICE')
    assert.equal(await add(manager.browser, lea, { personId: lea.id }), 'E_LINK_SELF')
  })

  test('lose their access at the next request', async ({ client, assert }) => {
    const { cpe, remi, pupilOfMartin } = await setup(client)
    const father = await signInAs(client, remi.id)
    const status = async () => {
      const response = await father.send('GET', `/api/pupils/${pupilOfMartin.id}`)
      return response.status()
    }
    assert.equal(await status(), 200)
    assert.equal(await setAccess(cpe.browser, pupilOfMartin, remi, { access: 'none' }), 'done')
    assert.equal(await status(), 403)
    assert.equal(await setAccess(cpe.browser, pupilOfMartin, remi, { access: 'follow' }), 'done')
    assert.equal(await status(), 200)
  })

  test('are changed only for the pupils in reach', async ({ client, assert }) => {
    const { cpe, admin, marc, paul, lea, remi } = await setup(client)
    const access = 'none'
    assert.equal(await setAccess(cpe.browser, paul, marc, { access }), 'E_PERSON_NOT_FOUND')
    assert.equal(await setAccess(cpe.browser, lea, remi, { access }), 'E_LINK_NOT_FOUND')
    assert.equal(await setAccess(admin.browser, lea, marc, { access }), 'E_RIGHT_MISSING')
    const past = { access, from: '2026-09-30' }
    assert.equal(await setAccess(cpe.browser, lea, marc, past), 'E_LINK_DATES')
    assert.equal(await setAccess(cpe.browser, lea, marc, { access }), 'done')
  })

  test('are not changed by the family', async ({ client, assert }) => {
    const { manager, marc, lea, paul, remi, pupilOfMartin } = await setup(client)
    await addGuardian(manager.person, lea)
    const none = { access: 'none' }
    for (const pupil of [lea, paul]) {
      assert.equal(await setAccess(manager.browser, pupil, marc, none), 'E_OWN_FAMILY')
    }
    for (const { id: personId } of [marc, manager.person]) {
      assert.equal(await add(manager.browser, pupilOfMartin, { personId }), 'E_OWN_FAMILY')
    }
    assert.equal(await setAccess(manager.browser, pupilOfMartin, remi, none), 'done')
  })

  test('stay away from the whole family of each other', async ({ client, assert }) => {
    const { manager, marc, lea, classmateOfPaul } = await setup(client)
    await addGuardian(manager.person, lea)
    const partner = await createPerson('Yves', 'Vidal')
    await partner.merge({ postalAddress: '3 rue Neuve', isContactConfidential: true }).save()
    await addGuardian(marc, classmateOfPaul)
    await addGuardian(partner, classmateOfPaul)

    const file = await manager.browser.send('GET', `/api/pupils/${classmateOfPaul.id}`)
    const { guardians } = file.body().data
    assert.lengthOf(guardians, 2)
    for (const { postalAddress, isContactHidden } of guardians) {
      assert.deepEqual(
        { postalAddress, isContactHidden },
        { postalAddress: null, isContactHidden: true }
      )
    }
    const page = await manager.browser.send('GET', `/api/people/${partner.id}`)
    assert.isNull(page.body().data.record)
    assert.equal(await edit(manager.browser, partner, { phone: '06' }), 'E_OWN_FAMILY')
    const personIds = [partner.id]
    assert.equal(
      await send(manager.browser, 'POST', '/api/accounts/codes', { personIds }),
      'E_OWN_FAMILY'
    )
  })

  test('stay away from a child who now works at the school', async ({ client, assert }) => {
    const { manager, marc, lea, paul, remi } = await setup(client)
    await addGuardian(marc, manager.person, 'full', {
      startsOn: '2020-09-01',
      endsOn: '2024-08-31',
    })
    for (const person of [marc, lea, paul]) {
      assert.equal(await edit(manager.browser, person, { phone: '06' }), 'E_OWN_FAMILY')
    }
    assert.equal(await setAccess(manager.browser, lea, marc, { access: 'none' }), 'E_OWN_FAMILY')
    assert.equal(await edit(manager.browser, remi, { phone: '06' }), 'done')
  })

  test('refuse days that do not exist', async ({ client, assert }) => {
    const { manager, remi, pupilOfMartin } = await setup(client)
    for (const from of ['2027-02-30', '01/12/2026', '2026-12-01T10:00', '9999-01-01', '']) {
      const body = { access: 'none', from }
      assert.equal(
        await setAccess(manager.browser, pupilOfMartin, remi, body),
        'VALIDATION_ERROR',
        from
      )
    }
  })
})

test.group('Records', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('change only the fields that are given', async ({ client, assert }) => {
    const { cpe, lea } = await setup(client)
    const birthDate = '2011-05-04'
    const postalAddress = '1 rue des Lilas\n75000 Paris'
    await edit(cpe.browser, lea, { birthDate, phone: '0611', postalAddress })
    assert.equal(
      await edit(cpe.browser, lea, { phone: null, lastName: null, firstName: 'Léana' }),
      'done'
    )
    await lea.refresh()
    const { firstName, lastName, phone } = lea
    assert.deepEqual(
      { firstName, lastName, phone, birthDate: lea.birthDate, postalAddress: lea.postalAddress },
      { firstName: 'Léana', lastName: 'Martin', phone: null, birthDate, postalAddress }
    )
  })

  test('refuse what is not valid', async ({ client, assert }) => {
    const { cpe, lea, remi } = await setup(client)
    const wrong = [
      { lastName: 'a\u0000b' },
      { postalAddress: 'a\u0000b' },
      { contactEmail: 'nowhere' },
      { birthDate: '2011-02-30' },
      { phone: '0'.repeat(31) },
    ]
    for (const body of wrong) {
      assert.equal(await edit(cpe.browser, lea, body), 'VALIDATION_ERROR', JSON.stringify(body))
    }
    assert.equal(await edit(cpe.browser, remi, { birthDate: '1980-01-01' }), 'E_BIRTH_DATE')
  })

  test('belong to the pupils in reach and to their guardians', async ({ client, assert }) => {
    const { admin, manager, cpe, lea, paul, marc, martin, substitute } = await setup(client)
    const change = { phone: '0612' }
    const results: Record<string, string[]> = { cpe: [], manager: [] }
    for (const [name, { browser }] of Object.entries({ cpe, manager })) {
      for (const person of [lea, paul, marc, martin, substitute]) {
        results[name].push(await edit(browser, person, change))
      }
    }
    assert.deepEqual(results, {
      cpe: ['done', 'E_PERSON_NOT_FOUND', 'done', 'done', 'E_PERSON_NOT_FOUND'],
      manager: ['done', 'done', 'done', 'done', 'E_PERSON_NOT_FOUND'],
    })
    assert.equal(await edit(admin.browser, lea, change), 'E_RIGHT_MISSING')
    assert.equal(await editStaff(admin.browser, substitute, change), 'done')
    for (const person of [lea, marc, martin]) {
      assert.equal(await editStaff(admin.browser, person, change), 'E_PERSON_NOT_FOUND')
    }
    assert.equal(await editStaff(manager.browser, substitute, change), 'E_RIGHT_MISSING')
  })

  test('are not changed by their owner or the family', async ({ client, assert }) => {
    const { manager, admin, lea, paul, marc, remi } = await setup(client)
    await addGuardian(manager.person, lea)
    for (const person of [manager.person, lea, paul, marc]) {
      assert.equal(await edit(manager.browser, person, { phone: '06' }), 'E_OWN_FAMILY')
    }
    assert.equal(await editStaff(admin.browser, admin.person, { phone: '06' }), 'E_OWN_FAMILY')
    assert.equal(await edit(manager.browser, remi, { phone: '06' }), 'done')
  })

  test('log a change of confidentiality once', async ({ client, assert }) => {
    const { cpe, remi } = await setup(client)
    await edit(cpe.browser, remi, { isContactConfidential: true })
    await edit(cpe.browser, remi, { isContactConfidential: true, phone: '06' })
    const kinds = await listKinds()
    assert.lengthOf(
      kinds.filter((kind) => kind === 'confidentiality_changed'),
      1
    )
  })
})
