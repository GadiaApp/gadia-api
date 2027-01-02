import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Group from '#models/group'
import Level from '#models/level'
import SchoolYear from '#models/school_year'
import { findSubject } from '#tests/helpers/courses'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'

const NEXT = { name: '2027-2028', startsOn: '2027-09-01', endsOn: '2028-08-31' }

/**
 * Léa and Nina of 2de B go up to Première, which is general or technological.
 */
async function setup(client: ApiClient) {
  const school = await createFamilies()
  const { browser } = await signInStaff(client, 'management')
  const next = await SchoolYear.create(NEXT)
  const level = await Level.create({ name: 'Première', position: 2 })
  const add = async (levelId: string, name: string, more: object = {}) => {
    const body = { name, hasElectives: false, ...more }
    const { id } = await dataOf(browser, 'POST', `/api/levels/${levelId}/trainings`, body)
    return id as string
  }
  const general = await add(level.id, 'Générale', { hasElectives: true })
  const sti = await add(level.id, 'STI2D')
  const maths = await findSubject('Maths')
  const { lea, pupilOfMartin: nina } = school
  const year = `/api/years/${next.id}`
  const choose = (pupilIds: string[], levelId = level.id) =>
    codeOf(browser, 'PUT', `${year}/choices`, { pupilIds, levelId, subjectIds: [maths.id] })
  const note = (pupilIds: string[], trainingId: string | null) =>
    codeOf(browser, 'PUT', `${year}/pupil-trainings`, { pupilIds, trainingId })
  const pupil = async (id: string) => {
    const pupils = await dataOf(browser, 'GET', `${year}/choices`)
    return pupils.find((one: any) => one.id === id)
  }
  const electives = () => dataOf(browser, 'GET', `${year}/levels/${level.id}/electives`)
  return {
    ...{ ...school, browser, next, level, general, sti, lea, nina, year },
    ...{ add, choose, note, pupil, electives },
  }
}

test.group('Trainings', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('guesses the usual training until somebody notes another', async ({ client, assert }) => {
    const { lea, nina, general, sti, level, note, pupil } = await setup(client)
    assert.containsSubset(await pupil(lea.id), {
      training: { id: general, hasElectives: true, isGuessed: true },
    })
    assert.isNull(await note([lea.id], sti))
    assert.containsSubset(await pupil(lea.id), {
      levelId: level.id,
      training: { id: sti, hasElectives: false, isGuessed: false },
    })
    assert.containsSubset(await pupil(nina.id), { training: { id: general } })
    assert.isNull(await note([lea.id], null))
    assert.containsSubset(await pupil(lea.id), { training: { isGuessed: true } })
  })

  test('keeps those of a technological training out of the electives', async ({
    client,
    assert,
  }) => {
    const { lea, nina, sti, choose, note, pupil, electives } = await setup(client)
    assert.isNull(await choose([lea.id, nina.id]))
    assert.isNull(await note([lea.id], sti))
    assert.containsSubset(await pupil(lea.id), { choice: null })
    const { choices } = await electives()
    assert.deepEqual(
      choices.map(({ id }: any) => id),
      [nina.id]
    )
    assert.equal(await choose([lea.id]), 'E_TRAINING_WITHOUT_ELECTIVES')
  })

  test('follows the training of the former class', async ({ client, assert }) => {
    const { browser, lea, sti, classB, add, pupil } = await setup(client)
    const former = await add(classB.levelId!, 'Hôtellerie', { nextId: sti })
    const url = `/api/groups/${classB.id}/trainings`
    assert.isNull(await codeOf(browser, 'PUT', url, { trainingIds: [former] }))
    assert.containsSubset(await pupil(lea.id), {
      training: { id: sti, hasElectives: false, isGuessed: false },
    })
  })

  test('refuses for a class the training of another level', async ({ client, assert }) => {
    const { browser, classB, sti } = await setup(client)
    const url = `/api/groups/${classB.id}/trainings`
    const code = await codeOf(browser, 'PUT', url, { trainingIds: [sti] })
    assert.equal(code, 'E_REFERENCE_NOT_FOUND')
  })

  test('always keeps one usual training in a level', async ({ client, assert }) => {
    const { browser, general, sti } = await setup(client)
    const usual = async () => {
      const trainings = await dataOf(browser, 'GET', '/api/trainings')
      return trainings.filter((one: any) => one.isDefault).map((one: any) => one.id)
    }
    assert.deepEqual(await usual(), [general])
    await codeOf(browser, 'PATCH', `/api/trainings/${sti}`, { isDefault: true })
    assert.deepEqual(await usual(), [sti])
    assert.isNull(await codeOf(browser, 'DELETE', `/api/trainings/${sti}`))
    assert.deepEqual(await usual(), [general])
  })

  test('refuses for a level the short name of another one', async ({ client, assert }) => {
    const { browser, level, classB } = await setup(client)
    const rename = (id: string, shortName: string) =>
      codeOf(browser, 'PATCH', `/api/levels/${id}`, { shortName })
    assert.isNull(await rename(level.id, '1RE'))
    assert.equal(await rename(classB.levelId!, '1re'), 'E_NAME_TAKEN')
  })

  test('prefers a training with electives, whatever came first', async ({ client, assert }) => {
    const { browser, classB, add } = await setup(client)
    const levelId = classB.levelId!
    await add(levelId, 'STL')
    const general = await add(levelId, 'Générale', { hasElectives: true })
    await add(levelId, 'Internationale', { hasElectives: true })
    const trainings = await dataOf(browser, 'GET', '/api/trainings')
    const usual = trainings.filter((one: any) => one.levelId === levelId && one.isDefault)
    assert.deepEqual(
      usual.map(({ id }: any) => id),
      [general]
    )
  })

  test('does not delete a training that a pupil has', async ({ client, assert }) => {
    const { browser, lea, sti, note } = await setup(client)
    await note([lea.id], sti)
    assert.equal(await codeOf(browser, 'DELETE', `/api/trainings/${sti}`), 'E_IN_USE')
  })

  test('copies the trainings of the classes with the year', async ({ client, assert }) => {
    const { browser, classB, next, year, add } = await setup(client)
    const training = await add(classB.levelId!, 'Générale et technologique')
    const trainingIds = [training]
    await codeOf(browser, 'PUT', `/api/groups/${classB.id}/trainings`, { trainingIds })
    const copy = { fromId: classB.schoolYearId, withCourses: false }
    assert.isNull(await codeOf(browser, 'POST', `${year}/copy`, copy))
    const place = await Group.query()
      .where({ schoolYearId: next.id, name: classB.name })
      .firstOrFail()
    const classes = await dataOf(browser, 'GET', `${year}/class-trainings`)
    assert.deepInclude(classes, { id: place.id, trainingIds })
  })
})
