import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import testUtils from '@adonisjs/core/services/test_utils'
import db from '@adonisjs/lucid/services/db'
import Level from '#models/level'
import PlacementWish from '#models/placement_wish'
import SchoolYear from '#models/school_year'
import { purgeChoices } from '#services/year_plan/choices'
import { addGuardian, createFamilies, signInStaff } from '#tests/helpers/family'
import { listAccesses } from '#tests/helpers/logs'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'

const NEXT = { name: '2027-2028', startsOn: '2027-09-01', endsOn: '2028-08-31' }
const REASON = 'Conflit en mars'

/**
 * Léa and Nina are in 2de B, Paul and Oscar in 1re A. The school life wants Nina and Oscar apart.
 */
async function setup(client: ApiClient) {
  const school = await createFamilies()
  const next = await SchoolYear.create(NEXT)
  const url = `/api/years/${next.id}/placement-wishes`
  const { browser, person } = await signInStaff(client, 'school_life')
  const nina = school.pupilOfMartin
  const oscar = school.classmateOfPaul
  const wish = { pupilIds: [nina.id, oscar.id], kind: 'never', reason: REASON }
  const { id } = await dataOf(browser, 'POST', url, wish)
  return {
    ...school,
    nina,
    oscar,
    next,
    url,
    browser,
    person,
    wish,
    one: `/api/placement-wishes/${id}`,
  }
}

test.group('Pupils apart or together', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('keeps one wish for two pupils, whatever their order', async ({ client, assert }) => {
    const { browser, url, wish, one, nina, oscar } = await setup(client)
    const reversed = { ...wish, pupilIds: wish.pupilIds.toReversed(), kind: 'together' }
    assert.equal(await codeOf(browser, 'POST', url, reversed), 'E_WISH_EXISTS')
    assert.isNull(await codeOf(browser, 'PUT', one, { ...reversed, reason: null }))
    const [known, ...others] = await dataOf(browser, 'GET', url)
    assert.isEmpty(others)
    assert.containsSubset(known, { kind: 'together', reason: null })
    assert.sameMembers(
      known.pupils.map(({ id }: any) => id),
      [nina.id, oscar.id]
    )
    assert.isNull(await codeOf(browser, 'DELETE', one))
    assert.isEmpty(await dataOf(browser, 'GET', url))
  })

  test('encrypts the reason, and logs who read and who wrote', async ({ client, assert }) => {
    const { browser, url, person, nina, oscar } = await setup(client)
    const { rows } = await db.rawQuery('select sealed_reason from placement_wishes')
    assert.notInclude(rows[0].sealed_reason.toString('utf8'), REASON)
    const [known] = await dataOf(browser, 'GET', url)
    assert.equal(known.reason, REASON)
    const accesses = await listAccesses()
    const lines = accesses.filter(({ action }) => action === 'placement.prepare')
    assert.isTrue(lines.every(({ personId }) => personId === person.id))
    assert.includeMembers(
      lines.map(({ targetId }) => targetId),
      [nina.id, oscar.id, null]
    )
  })

  test('opens nothing to those who teach, watch or administer', async ({ client, assert }) => {
    const { url, one, wish } = await setup(client)
    for (const role of ['supervisor', 'admin'] as const) {
      const { browser } = await signInStaff(client, role)
      assert.equal(await codeOf(browser, 'GET', url), 'E_RIGHT_MISSING', role)
      assert.equal(await codeOf(browser, 'POST', url, wish), 'E_RIGHT_MISSING', role)
      assert.equal(await codeOf(browser, 'DELETE', one), 'E_RIGHT_MISSING', role)
    }
  })

  test('never tells that a wish about a relative exists', async ({ client, assert }) => {
    const { browser, person, url, one, wish, oscar } = await setup(client)
    await addGuardian(person, oscar)
    assert.isEmpty(await dataOf(browser, 'GET', url))
    assert.equal(await codeOf(browser, 'PUT', one, wish), 'E_STRUCTURE_NOT_FOUND')
    assert.equal(await codeOf(browser, 'DELETE', one), 'E_STRUCTURE_NOT_FOUND')
    assert.equal(await codeOf(browser, 'POST', url, wish), 'E_OWN_FAMILY')
    assert.lengthOf(await PlacementWish.all(), 1)
  })

  test('hides a wish when one of the pupils is of another level', async ({ client, assert }) => {
    const { url, one, wish, classB } = await setup(client)
    const level = await Level.create({ name: 'Seconde', position: 10 })
    await classB.merge({ levelId: level.id }).save()
    const { browser } = await signInStaff(client, 'school_life', [level.id])
    assert.isEmpty(await dataOf(browser, 'GET', url))
    assert.equal(await codeOf(browser, 'DELETE', one), 'E_STRUCTURE_NOT_FOUND')
    assert.equal(await codeOf(browser, 'POST', url, wish), 'E_PERSON_NOT_FOUND')
  })

  test('forgets everything 30 days after the start of the year', async ({ client, assert }) => {
    await setup(client)
    const purgeOn = (day: string) => purgeChoices(DateTime.fromISO(`${day}T10:00:00Z`))
    assert.containsSubset(await purgeOn('2027-10-01'), { wishes: 0 })
    assert.containsSubset(await purgeOn('2027-10-02'), { wishes: 1 })
  })
})
