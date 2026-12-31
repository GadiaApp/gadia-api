import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import type { TestBrowser } from '#tests/helpers/browser'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import { listAccesses, listEvents } from '#tests/helpers/logs'
import { onSchoolDay } from '#tests/helpers/school_day'
import { protectPerson } from '#tests/helpers/second_step'
import { signInAs } from '#tests/helpers/signed_in'

const DATES = { from: '2026-10-01', until: '2026-10-15' }

/**
 * The teacher has a second step: a right lent by the management needs one
 */
async function setup(client: ApiClient) {
  const school = await createFamilies()
  const teacher = await signInAs(client, school.martin.id)
  await protectPerson(school.martin.id)
  return {
    ...school,
    teacher,
    admin: await signInStaff(client, 'admin'),
    manager: await signInStaff(client, 'management'),
    father: await signInAs(client, school.remi.id),
    pupil: await signInAs(client, school.lea.id),
  }
}

async function lend(browser: TestBrowser, borrowerId: string, actions: string[], dates = {}) {
  const body = { borrowerId, actions, ...DATES, ...dates }
  const response = await browser.send('POST', '/api/delegations', body)
  const { error } = response.body()
  return error ? error.code : 'done'
}

async function read(browser: TestBrowser, url = '/api/delegations') {
  const response = await browser.send('GET', url)
  return response.body().data
}

test.group('Loans | routes', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('show what each one gave and received', async ({ client, assert }) => {
    const { manager, teacher, martin } = await setup(client)
    assert.equal(await lend(manager.browser, martin.id, ['log.read', 'pupil.record']), 'done')
    const mine = await read(manager.browser)
    const { id, person, actions, from, until } = mine.given[0]
    assert.deepEqual({ from, until }, DATES)
    assert.equal(person.id, martin.id)
    assert.sameMembers(actions, ['log.read', 'pupil.record'])
    assert.deepEqual(mine.received, [])

    const theirs = await read(teacher)
    assert.equal(theirs.received[0].id, id)
    assert.equal(theirs.received[0].person.id, manager.person.id)
    assert.deepEqual(theirs.lendable, [
      'pupil.identity',
      'pupil.timetable',
      'lesson.note',
      'lesson.room',
      'room.book',
      'attendance.call',
      'record.write',
    ])
  })

  test('stop when the lender takes them back', async ({ client, assert }) => {
    const { manager, teacher, martin } = await setup(client)
    await lend(manager.browser, martin.id, ['log.read'])
    const { given } = await read(manager.browser)
    const url = `/api/delegations/${given[0].id}`
    const status = async () => {
      const response = await teacher.send('GET', '/api/logs/security')
      return response.status()
    }
    assert.equal(await status(), 200)
    const refused = await teacher.send('DELETE', url)
    assert.equal(refused.body().error.code, 'E_DELEGATION_NOT_FOUND')
    const done = await manager.browser.send('DELETE', url)
    assert.equal(done.status(), 200)
    assert.equal(await status(), 403)
    const after = await read(manager.browser)
    assert.deepEqual(after.given, [])
  })

  test('are for people who work at the school', async ({ client, assert }) => {
    const { manager, martin, father, pupil, remi } = await setup(client)
    for (const browser of [father, pupil]) {
      assert.equal(await lend(browser, martin.id, ['pupil.identity']), 'E_RIGHT_NOT_OWNED')
      const response = await browser.send('GET', '/api/colleagues')
      assert.equal(response.status(), 403)
      const { lendable } = await read(browser)
      assert.deepEqual(lendable, [])
    }
    assert.equal(await lend(manager.browser, remi.id, ['log.read']), 'E_BORROWER_REFUSED')
  })

  test('have limits in time and in rights', async ({ client, assert }) => {
    const { admin, manager, martin } = await setup(client)
    const tryDates = (from: string, until: string) =>
      lend(manager.browser, martin.id, ['log.read'], { from, until })
    assert.equal(await tryDates('2026-09-30', '2026-10-15'), 'E_LINK_DATES')
    assert.equal(await tryDates('2026-10-01', '2027-10-02'), 'E_LINK_DATES')
    assert.equal(await tryDates('2026-10-01', '2027-10-01'), 'done')
    assert.equal(await lend(admin.browser, martin.id, ['staff.manage']), 'E_RIGHT_NOT_LENDABLE')
    assert.equal(await lend(admin.browser, martin.id, ['pupil.record']), 'E_RIGHT_NOT_OWNED')
    assert.equal(await lend(admin.browser, martin.id, ['other']), 'VALIDATION_ERROR')
  })

  test('log the borrower and the lender', async ({ client, assert }) => {
    const { manager, teacher, martin, pupilOfMartin } = await setup(client)
    await lend(manager.browser, martin.id, ['pupil.record'])
    await teacher.send('GET', `/api/pupils/${pupilOfMartin.id}`)
    const lines = await listAccesses()
    const line = lines.find(({ action }) => action === 'pupil.record')
    assert.equal(line?.personId, martin.id)
    assert.equal(line?.lentBy, manager.person.id)
    assert.deepInclude(await listEvents(), {
      kind: 'right_lent',
      personId: martin.id,
      actorId: manager.person.id,
    })
  })

  test('find the colleagues of the day by name', async ({ client, assert }) => {
    const { manager, teacher, martin, remi } = await setup(client)
    const colleagues = await read(teacher, '/api/colleagues')
    const ids = colleagues.map(({ id }: { id: string }) => id)
    assert.include(ids, manager.person.id)
    assert.notInclude(ids, martin.id)
    assert.notInclude(ids, remi.id)
    assert.deepEqual(Object.keys(colleagues[0]).sort(), ['firstName', 'id', 'lastName'])
    const found = await read(manager.browser, '/api/colleagues?search=claire')
    assert.deepEqual(found, [{ id: martin.id, firstName: 'Claire', lastName: 'Martin' }])
    assert.deepEqual(await read(manager.browser, '/api/colleagues?search=petit'), [])
  })

  test('do not tell the birth name of a colleague', async ({ client, assert }) => {
    const { manager, martin } = await setup(client)
    await martin.merge({ lastName: 'Durand', usageName: 'Martin' }).save()
    const find = (name: string) => read(manager.browser, `/api/colleagues?search=${name}`)
    assert.deepEqual(await find('durand'), [])
    assert.lengthOf(await find('claire martin'), 1)
    await martin.merge({ usageName: '' }).save()
    assert.lengthOf(await find('durand'), 1)
  })
})

test.group('Right settings | routes', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('change what the teachers see', async ({ client, assert }) => {
    const { admin, teacher, manager, pupilOfMartin } = await setup(client)
    const seesGuardians = async () => {
      const file = await read(teacher, `/api/pupils/${pupilOfMartin.id}`)
      return file.guardians !== null
    }
    const put = async (browser: TestBrowser, key: string, body: object) => {
      const response = await browser.send('PUT', `/api/settings/rights/${key}`, body)
      return response.body().error?.code ?? 'done'
    }
    const key = 'teacher.pupil.guardians'
    assert.isFalse(await seesGuardians())
    assert.equal(await put(admin.browser, key, { isEnabled: true }), 'done')
    assert.isTrue(await seesGuardians())
    assert.deepEqual(await read(admin.browser, '/api/settings/rights'), [{ key, isEnabled: true }])
    assert.deepInclude(await listEvents(), {
      kind: 'setting_changed',
      personId: null,
      actorId: admin.person.id,
    })

    assert.equal(
      await put(admin.browser, 'pupil.log.read', { isEnabled: true }),
      'E_SETTING_NOT_FOUND'
    )
    assert.equal(await put(admin.browser, key, {}), 'VALIDATION_ERROR')
    assert.equal(await put(manager.browser, key, { isEnabled: false }), 'E_RIGHT_MISSING')
    assert.isTrue(await seesGuardians())
  })
})
