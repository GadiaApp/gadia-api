import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Level from '#models/level'
import SchoolYear from '#models/school_year'
import Training from '#models/training'
import { findSubject } from '#tests/helpers/courses'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'

const NEXT = { name: '2027-2028', startsOn: '2027-09-01', endsOn: '2028-08-31' }

/**
 * Léa goes up to Première, which is general or technological.
 */
async function setup(client: ApiClient) {
  const { lea } = await createFamilies()
  const { browser } = await signInStaff(client, 'management')
  const next = await SchoolYear.create(NEXT)
  const level = await Level.create({ name: 'Première', position: 2 })
  const levelId = level.id
  const general = await Training.create({ levelId, name: 'Générale', hasElectives: true })
  const sti = await Training.create({ levelId, name: 'STI2D', hasElectives: false })
  const [maths, arts] = await Promise.all(['Maths', 'Arts'].map((name) => findSubject(name)))
  const year = `/api/years/${next.id}`
  const pupilIds = [lea.id]
  const inGeneral = { levelId, trainingId: general.id, subjectIds: [maths.id] }
  const inSti = { levelId, trainingId: sti.id, subjectIds: [] }

  const ask = (stage: string, ...requests: object[]) =>
    codeOf(browser, 'PUT', `${year}/orientations`, { pupilIds, stage, requests })
  const decide = (trainingId: string | null) =>
    codeOf(browser, 'PUT', `${year}/orientation-decisions`, { pupilIds, trainingId })
  const read = async () => {
    const orientations = await dataOf(browser, 'GET', `${year}/orientations`)
    return orientations.find(({ id }: any) => id === lea.id)
  }
  const result = async () => {
    const pupils = await dataOf(browser, 'GET', `${year}/choices`)
    const { training, choice } = pupils.find(({ id }: any) => id === lea.id)
    return [training?.id ?? null, choice?.subjectIds ?? []]
  }
  return {
    ...{ browser, year, pupilIds, levelId, general, sti, maths, arts, inGeneral, inSti },
    ...{ ask, decide, read, result },
  }
}

test.group('Orientations', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('counts the intentions, then the final requests, then the decision', async ({
    client,
    assert,
  }) => {
    const { general, sti, maths, inGeneral, inSti, ask, decide, result } = await setup(client)
    assert.isNull(await ask('intention', inSti, inGeneral))
    assert.deepEqual(await result(), [sti.id, []])
    assert.isNull(await ask('final', inGeneral, inSti))
    assert.deepEqual(await result(), [general.id, [maths.id]])
    assert.isNull(await decide(sti.id))
    assert.deepEqual(await result(), [sti.id, []])
    assert.isNull(await decide(null))
    assert.deepEqual(await result(), [general.id, [maths.id]])
  })

  test('confirms the intentions without touching final requests', async ({ client, assert }) => {
    const { browser, year, pupilIds, inGeneral, inSti, ask, read } = await setup(client)
    const confirm = () => codeOf(browser, 'POST', `${year}/orientations/confirm`, { pupilIds })
    await ask('intention', inGeneral, inSti)
    assert.isNull(await confirm())
    assert.containsSubset(await read(), { finals: [inGeneral, inSti] })
    await ask('intention', inSti)
    await confirm()
    assert.containsSubset(await read(), { intentions: [inSti], finals: [inGeneral, inSti] })
  })

  test('keeps the other requests when electives are given at once', async ({ client, assert }) => {
    const { browser, year, pupilIds, levelId, arts, inGeneral, inSti, ask, read } =
      await setup(client)
    await ask('final', inGeneral, inSti)
    const body = { pupilIds, levelId, subjectIds: [arts.id] }
    assert.isNull(await codeOf(browser, 'PUT', `${year}/choices`, body))
    const { finals } = await read()
    assert.deepEqual(finals, [{ ...inGeneral, subjectIds: [arts.id] }, inSti])
  })

  test('puts first a training given at once, unless the school decided', async ({
    client,
    assert,
  }) => {
    const { browser, year, pupilIds, sti, general, inGeneral, inSti, ask, decide, read } =
      await setup(client)
    await ask('final', inGeneral)
    const give = (trainingId: string) =>
      codeOf(browser, 'PUT', `${year}/pupil-trainings`, { pupilIds, trainingId })
    assert.isNull(await give(sti.id))
    const { finals } = await read()
    assert.deepEqual(finals, [inSti, inGeneral])
    await decide(sti.id)
    assert.equal(await give(general.id), 'E_ORIENTATION_DECIDED')
  })

  test('refuses electives for a technological training', async ({ client, assert }) => {
    const { maths, inSti, ask } = await setup(client)
    const code = await ask('final', { ...inSti, subjectIds: [maths.id] })
    assert.equal(code, 'E_TRAINING_WITHOUT_ELECTIVES')
  })

  test('keeps what each training offers', async ({ client, assert }) => {
    const { browser, general, sti, maths, arts } = await setup(client)
    const offer = (id: string, electiveIds: string[], optionIds: string[]) =>
      codeOf(browser, 'PUT', `/api/trainings/${id}/offers`, { electiveIds, optionIds })
    assert.isNull(await offer(general.id, [maths.id], [arts.id, maths.id]))
    assert.equal(await offer(sti.id, [maths.id], []), 'E_TRAINING_WITHOUT_ELECTIVES')
    const trainings = await dataOf(browser, 'GET', '/api/trainings')
    assert.containsSubset(
      trainings.find(({ id }: any) => id === general.id),
      { electiveIds: [maths.id], optionIds: [arts.id] }
    )
  })
})
