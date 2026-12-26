import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import SchoolYear from '#models/school_year'
import { signInStaff } from '#tests/helpers/family'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'

const YEAR = { name: '2026-2027', startsOn: '2026-09-01', endsOn: '2027-08-31' }

const row = (description: string, start: string, end: string | null, population = '-') => ({
  description,
  population,
  start_date: `${start}:00+00:00`,
  end_date: end && `${end}:00+00:00`,
})

/** As the ministry writes them, in the winter then in the summer */
const HOLIDAYS = [
  row("Vacances d'Été", '2026-07-03T22:00', '2026-08-31T22:00', 'Élèves'),
  row('Vacances de la Toussaint', '2026-10-16T22:00', '2026-11-01T23:00'),
  row("Vacances d'Hiver", '2027-02-12T23:00', '2027-02-28T23:00'),
  row('Mi-carême', '2027-03-03T23:00', '2027-03-04T23:00', 'Saint-Martin'),
  row("Pont de l'Ascension", '2027-05-06T22:00', '2027-05-06T22:00'),
  row("Vacances d'Été", '2027-07-02T22:00', '2027-08-31T22:00', 'Enseignants'),
  row("Début des Vacances d'Été", '2027-07-02T22:00', '2027-07-02T22:00'),
]
const DAYS: Record<string, object> = {
  2026: { '2026-07-14': '14 juillet', '2026-11-01': 'Toussaint', '2026-11-11': '11 novembre' },
  2027: { '2027-05-06': 'Ascension', '2027-05-09': 'Un dimanche', '2027-07-14': '14 juillet' },
}

type Answer = (url: URL) => Response | Promise<Response>
const answerAll: Answer = ({ hostname, pathname }) =>
  hostname === 'data.education.gouv.fr'
    ? Response.json({ results: HOLIDAYS })
    : Response.json(DAYS[pathname.slice(-9, -5)])

test.group('Official calendar', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  onSchoolDay(group)

  const real = globalThis.fetch
  let asked: URL[] = []
  const answerWith = (answer: Answer) => {
    asked = []
    globalThis.fetch = async (url) => {
      asked.push(new URL(String(url)))
      return answer(asked.at(-1)!)
    }
  }
  group.each.setup(() => {
    answerWith(answerAll)
    return () => {
      globalThis.fetch = real
    }
  })

  async function setup(client: ApiClient) {
    const { browser } = await signInStaff(client, 'management')
    const year = await SchoolYear.create(YEAR)
    const url = `/api/years/${year.id}`
    return { browser, year, url, official: `${url}/official-closures?academy=lyon` }
  }

  test('ends the holidays the day before the lessons', async ({ client, assert }) => {
    const { browser, official } = await setup(client)
    const closures = await dataOf(browser, 'GET', official)
    assert.deepEqual(
      closures.map(({ name, kind, startsOn, endsOn }: any) => [name, kind, startsOn, endsOn]),
      [
        ['Vacances de la Toussaint', 'holidays', '2026-10-17', '2026-11-01'],
        ['11 novembre', 'public_holiday', '2026-11-11', '2026-11-11'],
        ['Vacances d’hiver', 'holidays', '2027-02-13', '2027-02-28'],
        ['Mi-carême (Saint-Martin)', 'holidays', '2027-03-04', '2027-03-04'],
        ['Ascension', 'public_holiday', '2027-05-06', '2027-05-06'],
        ['Pont de l’Ascension', 'bridge', '2027-05-07', '2027-05-07'],
        ['Vacances d’été', 'holidays', '2027-07-03', '2027-08-31'],
      ]
    )
    assert.deepEqual(
      closures.filter(({ isLocal }: any) => isLocal).map(({ name }: any) => name),
      ['Mi-carême (Saint-Martin)']
    )
  })

  test('only asks for an academy and dates', async ({ client, assert }) => {
    const { browser, official } = await setup(client)
    await dataOf(browser, 'GET', official)
    assert.sameMembers(
      asked.map(({ hostname, pathname }) => `${hostname}${pathname}`),
      [
        'data.education.gouv.fr/api/explore/v2.1/catalog/datasets/fr-en-calendrier-scolaire/records',
        'calendrier.api.gouv.fr/jours-feries/metropole/2026.json',
        'calendrier.api.gouv.fr/jours-feries/metropole/2027.json',
      ]
    )
    const wrong = official.replace('lyon', encodeURIComponent('Lyon" or 1=1'))
    assert.equal(await codeOf(browser, 'GET', wrong), 'VALIDATION_ERROR')
    assert.lengthOf(asked, 3)
  })

  test('adds what the school keeps, once', async ({ client, assert }) => {
    const { browser, official, url } = await setup(client)
    const read = () => dataOf(browser, 'GET', official)
    const published = await read()
    const closures = published.slice(0, 2).map(({ name, kind, startsOn, endsOn }: any) => ({
      name,
      kind,
      startsOn,
      endsOn,
    }))
    const add = () => dataOf(browser, 'POST', `${url}/closures/batch`, { closures })
    assert.deepEqual(await add(), { added: 2 })
    assert.deepEqual(await add(), { added: 0 })
    const { closures: kept } = await dataOf(browser, 'GET', url)
    assert.lengthOf(kept, 2)
    const again = await read()
    assert.lengthOf(
      again.filter(({ isKnown }: any) => isKnown),
      2
    )
  })

  test('keeps nothing when a closure is out of the year', async ({ client, assert }) => {
    const { browser, url } = await setup(client)
    const closure = (startsOn: string) => ({
      name: 'Pont',
      kind: 'bridge',
      startsOn,
      endsOn: startsOn,
    })
    const body = { closures: [closure('2026-10-05'), closure('2027-10-05')] }
    assert.equal(await codeOf(browser, 'POST', `${url}/closures/batch`, body), 'E_OUT_OF_YEAR')
    const { closures } = await dataOf(browser, 'GET', url)
    assert.lengthOf(closures, 0)
  })

  test('says when a source is down or has changed', async ({ client, assert }) => {
    const { browser, official } = await setup(client)
    const answers: Answer[] = [
      () => Promise.reject(new Error('No network')),
      () => new Response('Down', { status: 502 }),
      () => new Response('<html>'),
      () => Response.json({ results: [{ description: 3 }] }),
    ]
    for (const answer of answers) {
      answerWith(answer)
      assert.equal(await codeOf(browser, 'GET', official), 'E_OFFICIAL_CALENDAR_UNREACHABLE')
    }
  })

  test('is left to those who manage the year', async ({ client, assert }) => {
    const { official, url } = await setup(client)
    const { browser } = await signInStaff(client, 'school_life')
    assert.equal(await codeOf(browser, 'GET', official), 'E_RIGHT_MISSING')
    assert.equal(await codeOf(browser, 'POST', `${url}/closures/batch`, {}), 'E_RIGHT_MISSING')
    assert.lengthOf(asked, 0)
  })
})
