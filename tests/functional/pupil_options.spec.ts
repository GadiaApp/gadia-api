import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import testUtils from '@adonisjs/core/services/test_utils'
import Group from '#models/group'
import Level from '#models/level'
import PupilOption from '#models/pupil_option'
import SchoolYear from '#models/school_year'
import EnrolmentService from '#services/enrolment_service'
import { purgeChoices } from '#services/year_plan/choices'
import { findCourse, findSubject } from '#tests/helpers/courses'
import { addGuardian, createFamilies, signInStaff } from '#tests/helpers/family'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'

const NEXT = { name: '2027-2028', startsOn: '2027-09-01', endsOn: '2028-08-31' }

/**
 * Everybody in 2de B has maths with their class. Léa is the only one who has Latin.
 */
async function setup(client: ApiClient) {
  const school = await createFamilies()
  const { browser, person } = await signInStaff(client, 'management')
  const next = await SchoolYear.create(NEXT)
  const { classB, lea, pupilOfMartin: nina } = school
  const level = await Level.findOrFail(classB.levelId)
  const few = await Group.create({
    ...{ schoolYearId: classB.schoolYearId, levelId: level.id },
    ...{ kind: 'group' as const, name: 'LATIN' },
  })
  await findCourse(few.id, 'Latin')
  await new EnrolmentService().enrol({ pupilId: lea.id, groupId: few.id, from: '2026-09-01' })
  const [latin, theatre] = await Promise.all(['Latin', 'Théâtre'].map((name) => findSubject(name)))

  const year = `/api/years/${next.id}`
  const optionsOf = async (id: string) => {
    const pupils = await dataOf(browser, 'GET', `${year}/choices`)
    return pupils.find((one: any) => one.id === id).optionIds
  }
  const change = (pupilIds: string[], added: string[], removed: string[] = []) =>
    codeOf(browser, 'PUT', `${year}/options`, { pupilIds, added, removed })
  return { ...school, browser, person, year, level, lea, nina, latin, theatre, optionsOf, change }
}

test.group('Options and languages', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('takes from the former year what only a part of the level has', async ({
    client,
    assert,
  }) => {
    const { lea, nina, latin, optionsOf } = await setup(client)
    assert.deepEqual(await optionsOf(lea.id), [latin.id])
    assert.isEmpty(await optionsOf(nina.id))
  })

  test('leaves out what the pupils choose as electives', async ({ client, assert }) => {
    const { browser, year, level, lea, nina, latin, optionsOf } = await setup(client)
    const choice = { pupilIds: [nina.id], levelId: level.id, subjectIds: [latin.id] }
    assert.isNull(await codeOf(browser, 'PUT', `${year}/choices`, choice))
    assert.isEmpty(await optionsOf(lea.id))
  })

  test('leaves out what the school offers as an elective', async ({ client, assert }) => {
    const { browser, lea, latin, optionsOf } = await setup(client)
    const url = `/api/subjects/${latin.id}`
    assert.isNull(await codeOf(browser, 'PATCH', url, { isElective: true }))
    assert.isEmpty(await optionsOf(lea.id))
  })

  test('counts the parts of an option as one', async ({ client, assert }) => {
    const { browser, lea, latin, theatre, optionsOf } = await setup(client)
    const url = `/api/subjects/${theatre.id}/parts`
    assert.isNull(await codeOf(browser, 'PUT', url, { partIds: [theatre.id, latin.id] }))
    assert.deepEqual(await optionsOf(lea.id), [theatre.id])
  })

  test('adds and removes options without touching the others', async ({ client, assert }) => {
    const { lea, nina, latin, theatre, optionsOf, change } = await setup(client)
    assert.isNull(await change([lea.id, nina.id], [theatre.id]))
    assert.sameMembers(await optionsOf(lea.id), [latin.id, theatre.id])
    assert.deepEqual(await optionsOf(nina.id), [theatre.id])
    assert.isNull(await change([lea.id], [], [latin.id, theatre.id]))
    assert.isEmpty(await optionsOf(lea.id))
  })

  test('refuses a relative and an unknown subject', async ({ client, assert }) => {
    const { person, nina, level, theatre, change } = await setup(client)
    assert.equal(await change([nina.id], [level.id]), 'E_REFERENCE_NOT_FOUND')
    await addGuardian(person, nina)
    assert.equal(await change([nina.id], [theatre.id]), 'E_OWN_FAMILY')
    assert.isEmpty(await PupilOption.all())
  })

  test('forgets the options once the year is over', async ({ client, assert }) => {
    const { nina, theatre, change } = await setup(client)
    await change([nina.id], [theatre.id])
    const purgeOn = (day: string) => purgeChoices(DateTime.fromISO(`${day}T10:00:00Z`))
    assert.containsSubset(await purgeOn('2028-08-31'), { options: 0 })
    assert.containsSubset(await purgeOn('2028-09-01'), { options: 1 })
  })
})
