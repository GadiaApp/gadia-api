import { randomUUID } from 'node:crypto'
import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import StaffRole from '#models/staff_role'
import type { TestBrowser } from '#tests/helpers/browser'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import { lendRights } from '#tests/helpers/loans'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'

const PHONE = '+33 6 39 98 00 01'

async function setup(client: ApiClient) {
  const school = await createFamilies()
  await school.marc.merge({ phone: PHONE }).save()
  await school.lea
    .merge({ nationalNumber: '1234567890A', birthPlace: 'Lyon', birthDate: '2010-05-04' })
    .save()
  const { person, browser } = await signInStaff(client, 'supervisor')
  return { ...school, person, browser }
}

test.group('Supervisors', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('see the pupils of a class, and how to reach their guardians', async ({
    client,
    assert,
  }) => {
    const { browser, lea, marc, classB } = await setup(client)
    const sheet = await dataOf(browser, 'GET', `/api/groups/${classB.id}`)
    assert.include(JSON.stringify(sheet), lea.id)
    const file = await dataOf(browser, 'GET', `/api/pupils/${lea.id}`)
    const father = file.guardians.find(({ id }: { id: string }) => id === marc.id)
    assert.deepInclude(father, { phone: PHONE, access: null })
    assert.isNull(file.record)
    assert.isNull(file.history)
    assert.isNull(file.departure)
    for (const secret of ['1234567890A', 'Lyon', '2010-05-04'])
      assert.notInclude(JSON.stringify(file), secret)
  })

  test('do not see what protects a guardian', async ({ client, assert }) => {
    const { browser, person, lea, marc, martin } = await setup(client)
    await martin.merge({ isContactConfidential: true, phone: '+33 6 39 98 00 02' }).save()
    await marc.related('wards').query().where({ pupilId: lea.id }).update({ access: 'none' })
    const url = `/api/pupils/${lea.id}`
    const read = async () => {
      const file = await dataOf(browser, 'GET', url)
      return file.guardians.map(({ id, access, phone, isContactHidden }: any) => ({
        id,
        access,
        phone,
        isContactHidden,
      }))
    }
    const mother = { id: martin.id, access: null, phone: null, isContactHidden: true }
    assert.deepEqual(await read(), [mother])

    const { person: cpe } = await signInStaff(client, 'school_life')
    await lendRights(cpe.id, person.id, 'pupil.guardians')
    const seen = await read()
    assert.lengthOf(seen, 2)
    assert.deepInclude(seen, {
      id: martin.id,
      access: 'full',
      phone: '+33 6 39 98 00 02',
      isContactHidden: false,
    })
  })

  test('do not see the accesses of a guardian, even as administrators', async ({
    client,
    assert,
  }) => {
    const { marc, person, browser } = await setup(client)
    await StaffRole.create({ personId: person.id, role: 'admin', startsOn: '2026-09-01' })
    const url = `/api/people/${marc.id}`
    const before = await dataOf(browser, 'GET', url)
    assert.isEmpty(before.wards)
    const { person: cpe } = await signInStaff(client, 'school_life')
    await lendRights(cpe.id, person.id, 'pupil.guardians')
    const after = await dataOf(browser, 'GET', url)
    assert.lengthOf(after.wards, 2)
  })

  test('change nothing and manage no account', async ({ client, assert }) => {
    const { browser, lea, marc, classB } = await setup(client)
    const day = '2026-10-01'
    const refused: [string, string, object?][] = [
      ['GET', '/api/people?search=martin'],
      ['GET', `/api/people/${lea.id}`],
      ['GET', '/api/staff'],
      ['GET', '/api/people/export'],
      ['PATCH', `/api/people/${lea.id}`, { phone: null }],
      ['POST', '/api/accounts/codes', { personIds: [lea.id] }],
      ['DELETE', `/api/people/${marc.id}/account/mfa`],
      ['POST', '/api/departures', { pupilIds: [lea.id], lastDay: day }],
      ['PUT', `/api/pupils/${lea.id}/guardians/${marc.id}`, { access: 'none', from: day }],
      ['POST', '/api/staff', { personId: marc.id, role: 'admin', from: day }],
      ['PATCH', `/api/groups/${classB.id}`, { name: 'Other' }],
      ['POST', '/api/subjects', { name: 'Other' }],
      ['GET', '/api/logs/accesses'],
      ['GET', '/api/imports'],
      ['PUT', '/api/settings/rights/teacher.pupil.guardians', { isEnabled: true }],
      ['POST', `/api/people/${marc.id}/account/disable`],
    ]
    for (const [method, url, body] of refused) {
      const code = await codeOf(browser, method as 'GET', url, body)
      assert.match(code ?? 'done', /^E_(RIGHT_MISSING|PERSON_NOT_FOUND)$/, `${method} ${url}`)
    }
  })

  test('must have a second step', async ({ client, assert }) => {
    const { substitute } = await createFamilies()
    const browser = await signInAs(client, substitute.id)
    await StaffRole.create({
      personId: substitute.id,
      role: 'supervisor',
      startsOn: '2026-09-01',
    })
    const session = await dataOf(browser, 'GET', '/api/auth/session')
    assert.equal(session.step, 'setup')
  })

  test('are named by an administrator, for the whole school', async ({ client, assert }) => {
    const { remi, classB } = await createFamilies()
    const { browser: admin } = await signInStaff(client, 'admin')
    const role = { personId: remi.id, role: 'supervisor', from: '2026-10-01' }
    const give = (body: object, browser: TestBrowser = admin) =>
      codeOf(browser, 'POST', '/api/staff', body)
    assert.equal(await give({ ...role, levelIds: [classB.levelId] }), 'E_ROLE_LEVELS')
    assert.equal(await give({ ...role, role: randomUUID() }), 'VALIDATION_ERROR')
    assert.isNull(await give(role))
    const [given] = await StaffRole.query().where({ personId: remi.id })
    assert.equal(given.role, 'supervisor')
  })

  test('lend only what they hold', async ({ client, assert }) => {
    const { browser, martin } = await setup(client)
    const loan = { borrowerId: martin.id, from: '2026-10-01', until: '2026-10-02' }
    const lend = (action: string) =>
      codeOf(browser, 'POST', '/api/delegations', { ...loan, actions: [action] })
    assert.equal(await lend('pupil.record'), 'E_RIGHT_NOT_OWNED')
    assert.isNull(await lend('pupil.guardians'))
  })
})
