import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import Level from '#models/level'
import Person from '#models/person'
import SchoolYear from '#models/school_year'
import Training from '#models/training'
import { findSubject } from '#tests/helpers/courses'
import { createFamilies, signInStaff } from '#tests/helpers/family'
import { runJobs } from '#tests/helpers/jobs'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'

const NEXT = { name: '2027-2028', startsOn: '2027-09-01', endsOn: '2028-08-31' }
const HEADER = 'Nom;Prénom;Date de naissance;Niveau;Spécialités;Options'

/**
 * Léa of 2de B goes to Première. Émile comes from another school.
 */
async function setup(client: ApiClient) {
  const school = await createFamilies()
  const { browser } = await signInStaff(client, 'management')
  const next = await SchoolYear.create(NEXT)
  const level = await Level.create({ name: 'Première', position: 2 })
  await school.lea.merge({ birthDate: '2011-05-04' }).save()
  const [maths, latin] = await Promise.all(['Maths', 'Latin'].map((name) => findSubject(name)))
  const url = `/api/years/${next.id}`

  const load = async (...lines: string[]) => {
    const { id } = await dataOf(browser, 'POST', '/api/imports', { yearId: next.id })
    const file = Buffer.from([HEADER, ...lines, ''].join('\n'))
    await browser.upload('POST', `/api/imports/${id}/files`, 'file', file, 'voeux.csv')
    const code = await codeOf(browser, 'POST', `/api/imports/${id}/check`)
    if (code) throw new Error(code)
    await runJobs()
    const { fingerprint } = await dataOf(browser, 'GET', `/api/imports/${id}`)
    const refused = await codeOf(browser, 'POST', `/api/imports/${id}/apply`, { fingerprint })
    await runJobs()
    return refused
  }
  const pupilsByName = async () => {
    const pupils = await dataOf(browser, 'GET', `${url}/choices`)
    return new Map<string, any>(pupils.map((one: any) => [one.firstName, one]))
  }
  return { ...school, browser, next, level, maths, latin, url, load, pupilsByName }
}

test.group('Import | choices of the next year', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  test('brings the choices, the options and the newcomers', async ({ client, assert }) => {
    const { load, pupilsByName, level, maths, latin } = await setup(client)
    const code = await load(
      'Martin;Léa;04/05/2011;Première;Maths;Latin',
      'Colin;Émile;27/01/2011;Première;Maths;'
    )
    assert.isNull(code)
    const pupils = await pupilsByName()
    const choice = { levelId: level.id, subjectIds: [maths.id] }
    assert.containsSubset(pupils.get('Léa'), { choice, optionIds: [latin.id] })
    assert.containsSubset(pupils.get('Émile'), {
      ...{ choice, levelId: level.id },
      ...{ formerClass: null, nextClass: null },
    })
  })

  test('lets a newcomer leave the waiting group for a class', async ({ client, assert }) => {
    const { browser, load, next, level, pupilsByName } = await setup(client)
    await load('Colin;Émile;27/01/2011;Première;;')
    const emile = await Person.query().where({ firstName: 'Émile' }).firstOrFail()
    const pupils = await pupilsByName()
    assert.containsSubset(pupils.get('Émile'), { levelId: level.id, choice: null })
    const waiting = { schoolYearId: next.id, isWaiting: true }
    assert.lengthOf(await Group.query().where(waiting), 1)

    const values = { schoolYearId: next.id, levelId: level.id, kind: 'class' as const }
    const place = await Group.create({ ...values, name: '1re X' })
    const body = { pupilIds: [emile.id] }
    assert.isNull(await codeOf(browser, 'POST', `/api/groups/${place.id}/pupils`, body))
    const links = await Enrolment.query().where('pupilId', emile.id)
    assert.deepEqual(
      links.map(({ groupId }) => groupId),
      [place.id]
    )
    assert.isEmpty(await Group.query().where(waiting))
  })

  test('brings nothing twice', async ({ client, assert }) => {
    const { load, next } = await setup(client)
    const line = 'Colin;Émile;27/01/2011;Première;Maths;Latin'
    await load(line)
    await load(line)
    assert.lengthOf(await Person.query().where({ firstName: 'Émile' }), 1)
    const inYear = Enrolment.query().whereHas('group', (one) => one.where('schoolYearId', next.id))
    assert.lengthOf(await inYear, 1)
  })

  test('notes the training, and lets go a pupil whom the file forgets', async ({
    client,
    assert,
  }) => {
    const {
      browser,
      next,
      level,
      lea,
      pupilOfMartin: nina,
      url,
      pupilsByName,
    } = await setup(client)
    const sti = await Training.create({ levelId: level.id, name: 'STI2D', hasElectives: false })
    const { id } = await dataOf(browser, 'POST', '/api/imports', { yearId: next.id })
    const lines = ['Nom;Prénom;Date de naissance;Niveau;Formation']
    const file = Buffer.from([...lines, 'Martin;Léa;04/05/2011;Première;STI2D', ''].join('\n'))
    await browser.upload('POST', `/api/imports/${id}/files`, 'file', file, 'voeux.csv')
    assert.isNull(await codeOf(browser, 'POST', `/api/imports/${id}/check`))
    await runJobs()
    const key = `absent:choice:${nina.id}`
    const before = await dataOf(browser, 'GET', `/api/imports/${id}`)
    const { endsOn } = await SchoolYear.query().whereNot('id', next.id).firstOrFail()
    const answer = {
      fingerprint: before.fingerprint,
      decisions: [{ key, choice: endsOn }],
    }
    assert.isNull(await codeOf(browser, 'PUT', `/api/imports/${id}/decisions`, answer))
    await runJobs()
    const { fingerprint } = await dataOf(browser, 'GET', `/api/imports/${id}`)
    await codeOf(browser, 'POST', `/api/imports/${id}/apply`, { fingerprint })
    await runJobs()
    const pupils = await pupilsByName()
    assert.containsSubset(pupils.get(lea.firstName), { training: { id: sti.id, isGuessed: false } })
    const rows = await dataOf(browser, 'GET', `${url}/choices`)
    assert.isFalse(rows.some((one: any) => one.id === nina.id))
  })
})
