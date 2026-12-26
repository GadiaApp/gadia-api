import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Person from '#models/person'
import { openStaffNumber, sealStaffNumber } from '#services/staff_number'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'
import { createStaff, signInAs } from '#tests/helpers/signed_in'

const PUPIL = { nationalNumber: '123456789AB', birthPlace: 'Lyon' }
const STAFF = '12A3456789BCD'

async function setup(client: ApiClient) {
  const school = await createFamilies()
  await Person.query().where({ id: school.pupilOfMartin.id }).update(PUPIL)
  const signIn = async (role: Parameters<typeof signInStaff>[1]) => {
    const { browser } = await signInStaff(client, role)
    return browser
  }
  return { ...school, signIn, url: `/api/pupils/${school.pupilOfMartin.id}` }
}

test.group('Official numbers', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('of a pupil are only read by the school life and the management', async ({
    client,
    assert,
  }) => {
    const { martin, remi, pupilOfMartin, signIn, url } = await setup(client)
    for (const role of ['school_life', 'management'] as const) {
      const { record } = await dataOf(await signIn(role), 'GET', url)
      assert.deepInclude(record, PUPIL)
    }
    for (const id of [martin.id, remi.id, pupilOfMartin.id]) {
      const browser = await signInAs(client, id)
      const response = await browser.send('GET', url)
      assert.notInclude(response.text(), PUPIL.nationalNumber)
      assert.notInclude(response.text(), PUPIL.birthPlace)
    }
  })

  test('of a pupil can be changed, and belong to one person', async ({ client, assert }) => {
    const { paul, classmateOfPaul, martin, signIn } = await setup(client)
    const management = await signIn('management')
    const change = (id: string, body: object) =>
      codeOf(management, 'PATCH', `/api/people/${id}`, body)
    assert.equal(
      await change(classmateOfPaul.id, { nationalNumber: PUPIL.nationalNumber }),
      'E_NATIONAL_NUMBER_TAKEN'
    )
    assert.isNull(await change(paul.id, { nationalNumber: '987654321zz', birthPlace: 'Paris' }))
    const { nationalNumber } = await Person.findOrFail(paul.id)
    assert.equal(nationalNumber, '987654321ZZ')
    assert.isNotNull(await change(martin.id, { birthPlace: 'Paris' }))
  })

  test('of the staff are encrypted, and only read by the administrator', async ({
    client,
    assert,
  }) => {
    const { signIn } = await setup(client)
    const colleague = await createStaff('school_life')
    const url = `/api/people/${colleague.id}`
    const admin = await signIn('admin')
    assert.isNull(
      await codeOf(admin, 'PATCH', `/api/staff/people/${colleague.id}`, { staffNumber: STAFF })
    )
    const { staffNumber } = await Person.findOrFail(colleague.id)
    assert.notInclude(staffNumber!, STAFF)
    const { record } = await dataOf(admin, 'GET', url)
    assert.equal(record.staffNumber, STAFF)

    const management = await signIn('management')
    const response = await management.send('GET', url)
    assert.notInclude(response.text(), STAFF)
  })

  test('of the staff do not open for somebody else', async ({ assert }) => {
    const one = new Person().merge({ id: 'one' })
    one.staffNumber = sealStaffNumber('one', STAFF)
    const other = new Person().merge({ id: 'other', staffNumber: one.staffNumber })
    assert.equal(openStaffNumber(one), STAFF)
    assert.isNull(openStaffNumber(other))
  })
})
