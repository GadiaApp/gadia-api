import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import SchoolYear from '#models/school_year'
import type { TestBrowser } from '#tests/helpers/browser'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import { onSchoolDay } from '#tests/helpers/school_day'
import { signInAs } from '#tests/helpers/signed_in'

/**
 * Léa moved from a former class to the one of today, a year later
 */
async function setup(client: ApiClient) {
  const school = await createFamilies()
  const former = await SchoolYear.create({
    name: '2025-2026',
    startsOn: '2025-09-01',
    endsOn: '2026-08-31',
  })
  const link = { pupilId: school.lea.id }
  const groups = await Group.createMany([
    { schoolYearId: former.id, kind: 'class', name: '3e A' },
    { schoolYearId: former.id, kind: 'group', name: 'Latin' },
  ])
  const [oldClass, latin] = groups
  await Enrolment.createMany([
    {
      ...link,
      groupId: oldClass.id,
      kind: 'class',
      startsOn: '2025-09-01',
      endsOn: '2026-08-31',
    },
    {
      ...link,
      groupId: latin.id,
      kind: 'group',
      startsOn: '2025-09-01',
      endsOn: '2025-12-19',
    },
  ])
  const read = async (browser: TestBrowser) => {
    const response = await browser.send('GET', `/api/pupils/${school.lea.id}`)
    response.assertStatus(200)
    return response.body().data
  }
  return { ...school, read, cpe: (levels?: string[]) => signInStaff(client, 'school_life', levels) }
}

test.group('Schooling history', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('gives every class and group with its dates, the last one first', async ({
    client,
    assert,
  }) => {
    const { cpe, read, classB } = await setup(client)
    const { browser } = await cpe([classB.levelId!])
    const { history, groups } = await read(browser)
    const rows = history.map(({ name, kind, startsOn, endsOn }: Record<string, string>) => [
      name,
      kind,
      startsOn,
      endsOn,
    ])
    const [current, ...others] = rows
    assert.deepInclude(current, classB.name)
    assert.deepEqual(others, [
      ['3e A', 'class', '2025-09-01', '2026-08-31'],
      ['Latin', 'group', '2025-09-01', '2025-12-19'],
    ])
    assert.deepEqual(
      groups.map(({ name }: { name: string }) => name),
      [classB.name]
    )
  })

  test('is for the school life and the management only', async ({ client, assert }) => {
    const { read, lea, marc, martin } = await setup(client)
    const { browser: manager } = await signInStaff(client, 'management')
    const forManager = await read(manager)
    assert.lengthOf(forManager.history, 3)
    const { browser: admin } = await signInStaff(client, 'admin')
    const forAdmin = await read(admin)
    assert.isNull(forAdmin.history)
    for (const { id } of [lea, marc, martin]) {
      const file = await read(await signInAs(client, id))
      assert.isNull(file.history)
      assert.notInclude(JSON.stringify(file), '3e A')
    }
  })
})
