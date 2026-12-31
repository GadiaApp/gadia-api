import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from '@japa/runner'
import type { TestContext } from '@japa/runner/core'
import ace from '@adonisjs/core/services/ace'
import config from '@adonisjs/core/services/config'
import testUtils from '@adonisjs/core/services/test_utils'
import SecurityEvent from '#models/security_event'
import { skyOf, readTownWeather, settledWeather } from '#services/weather/town_weather'
import { towns } from '#services/weather/towns'
import { signInStaff } from '#tests/helpers/family'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'

const SETTING = '/api/settings/weather'
const KEY = 'secret.of.this.server.never.shown'

/**
 * Answers that Météo-France really gave
 */
const sample = (name: string) =>
  readFileSync(new URL(`../fixtures/weather/${name}.xml`, import.meta.url), 'utf8')

const SAMPLES: Record<string, string> = {
  TEMPERATURE: sample('temperature'),
  TOTAL_CLOUD_COVER: sample('cloud_cover'),
  TOTAL_PRECIPITATION: sample('rain'),
  PRECIPITATION_TYPE_60_MIN: sample('rain_kind'),
}

/**
 * Runs come out late: those after "lastRun" do not exist yet
 */
async function startMeteoFrance(cleanup: TestContext['cleanup'], lastRun: string, status = 200) {
  const asked: { id: string; subsets: string[]; key?: string }[] = []
  const server = createServer((request, response) => {
    const { searchParams } = new URL(request.url!, 'http://local')
    const id = searchParams.get('coverageid')!
    asked.push({
      id,
      subsets: searchParams.getAll('subset'),
      key: request.headers.apikey as string,
    })
    const [name, rest] = [id.split('__')[0], id.split('___')[1]]
    if (status !== 200) response.writeHead(status).end('{}')
    else if (rest.slice(0, 20) > lastRun) response.writeHead(404).end(sample('refused_hour'))
    else response.end(SAMPLES[name])
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  config.set('identity.allowsLocalProvider', true)
  config.set('weather.key', KEY)
  const former = config.get('weather.url')
  config.set('weather.url', `http://127.0.0.1:${(server.address() as AddressInfo).port}`)
  cleanup(() => {
    config.set('identity.allowsLocalProvider', false)
    config.set('weather.key', null)
    config.set('weather.url', former)
    server.closeAllConnections()
    server.close()
  })
  return asked
}

const HOUR = { temperature: 10, clouds: 0, rain: 0, rainKind: 0 }

test.group('Sky', () => {
  test('is told in one word: {sky}')
    .with([
      { sky: 'sun', values: { clouds: 10 } },
      { sky: 'bright', values: { clouds: 50 } },
      { sky: 'cloud', values: { clouds: 98 } },
      { sky: 'rain', values: { clouds: 98, rain: 1.1, rainKind: 201 } },
      { sky: 'snow', values: { clouds: 98, rain: 1.1, rainKind: 5 } },
      { sky: 'cloud', values: { clouds: 98, rain: 0.02, rainKind: 1 } },
    ])
    .run(({ assert }, { sky, values }) => assert.equal(skyOf({ ...HOUR, ...values }), sky))
})

test.group('Weather', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  group.each.setup(() => {
    const { read } = towns
    let count = 0
    towns.read = async () => [
      {
        ...{ code: '40192', name: 'Mont-de-Marsan', department: '40' },
        ...{ latitude: 43.8931 + count++, longitude: -0.5009 },
      },
    ]
    return () => {
      towns.read = read
    }
  })
  onSchoolDay(group)

  test('of the town is shown now and later in the day', async ({ client, assert, cleanup }) => {
    const asked = await startMeteoFrance(cleanup, '2026-10-01T06.00.00Z')
    const { browser } = await signInStaff(client, 'management')
    const { towns: found } = await dataOf(browser, 'GET', `${SETTING}/towns?search=marsan`)
    assert.deepEqual(found, [{ code: '40192', name: 'Mont-de-Marsan', department: '40' }])
    assert.isNull(await codeOf(browser, 'PUT', SETTING, { townCode: '40192' }))
    assert.deepEqual(await dataOf(browser, 'GET', SETTING), {
      hasKey: true,
      town: 'Mont-de-Marsan',
    })

    const first = await readTownWeather()
    assert.isFalse(first.isAvailable)
    await settledWeather()
    const weather = await readTownWeather()
    assert.containsSubset(weather, { isAvailable: true, town: 'Mont-de-Marsan' })
    assert.deepEqual(weather.moments, [
      { hour: null, sky: 'rain', temperature: 9 },
      { hour: 17, sky: 'rain', temperature: 9 },
    ])
    assert.isTrue(asked.every(({ key }) => key === KEY))
    const last = asked.at(-1)!
    assert.include(last.id, '2026-10-01T06.00.00Z')
    assert.isTrue(last.subsets.some((one) => /^lat\(\d+\.\d\d\)$/.test(one)))
    const event = await SecurityEvent.findByOrFail('kind', 'setting_changed')
    assert.equal(event.detail, 'weather.town 40192')
  })

  test('is not offered without a key', async ({ client, assert }) => {
    const { browser } = await signInStaff(client, 'management')
    assert.deepEqual(await dataOf(browser, 'GET', SETTING), { hasKey: false, town: null })
    assert.equal(await codeOf(browser, 'PUT', SETTING, { townCode: '40192' }), 'E_WEATHER_MISSING')
    assert.isNull(await codeOf(browser, 'PUT', SETTING, { townCode: null }))
  })

  test('says so when Météo-France does not answer', async ({ client, assert, cleanup }) => {
    await startMeteoFrance(cleanup, '', 500)
    const { browser } = await signInStaff(client, 'management')
    towns.read = async () => [
      { code: '33063', name: 'Bordeaux', department: '33', latitude: 44.84, longitude: -0.58 },
    ]
    await codeOf(browser, 'PUT', SETTING, { townCode: '33063' })
    await readTownWeather()
    await settledWeather()
    assert.containsSubset(await readTownWeather(), { isAvailable: false, moments: [] })
  })
})

test.group('Check of the weather from the server', () => {
  test('tells when this server has no key', async ({ assert }) => {
    const command = await ace.exec('weather:check', [])
    command.assertFailed()
    assert.match(command.error.message, /^missing: /)
  })

  test('accepts a key that works', async ({ cleanup }) => {
    await startMeteoFrance(cleanup, '9999')
    const command = await ace.exec('weather:check', [])
    command.assertSucceeded()
  })

  test('names the problem: {reason}')
    .with([
      { reason: 'key', status: 401 },
      { reason: 'key', status: 403 },
      { reason: 'busy', status: 429 },
      { reason: 'connection', status: 500 },
    ])
    .run(async ({ assert, cleanup }, { reason, status }) => {
      await startMeteoFrance(cleanup, '', status)
      const command = await ace.exec('weather:check', [])
      command.assertFailed()
      assert.isTrue(command.error.message.startsWith(`${reason}: `), command.error.message)
      assert.notInclude(command.error.message, KEY)
    })
})
