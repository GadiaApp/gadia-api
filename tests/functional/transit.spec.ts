import { writeFile } from 'node:fs/promises'
import { DateTime } from 'luxon'
import type { ApiClient } from '@japa/api-client'
import { test } from '@japa/runner'
import testUtils from '@adonisjs/core/services/test_utils'
import TransitDeparture from '#models/transit_departure'
import TransitNetwork from '#models/transit_network'
import departures from '#services/displays/panels/departures'
import SchoolDay from '#services/displays/school_day'
import { catalogue } from '#services/transit/catalogue'
import NetworkReader from '#services/transit/network_reader'
import { pack } from '#tests/helpers/archives'
import { linkDisplay, pageOf } from '#tests/helpers/displays'
import { signInStaff } from '#tests/helpers/family'
import { codeOf, dataOf } from '#tests/helpers/requests'
import { onSchoolDay } from '#tests/helpers/school_day'

const SETTING = '/api/settings/transit'
const NETWORKS = `${SETTING}/networks`

const DATASETS = [
  {
    type: 'public-transit',
    title: 'Réseau de Mont-de-Marsan',
    resources: [
      { id: 11, format: 'GTFS', url: 'https://example.org/11', is_available: false },
      { id: 12, format: 'GTFS', url: 'https://example.org/12' },
    ],
  },
  {
    type: 'public-transit',
    title: 'Réseau de Bordeaux',
    resources: [
      { id: 21, format: 'GTFS', title: 'Bus', url: 'https://example.org/21' },
      { id: 22, format: 'GTFS', title: 'Tram', url: 'https://example.org/22' },
      {
        ...{ id: 23, format: 'gtfs-rt', url: 'https://example.org/23' },
        features: ['trip_updates'],
      },
    ],
  },
  { type: 'bike-data', title: 'Vélos de Bordeaux', resources: [] },
]

const TIMETABLE = {
  'agency.txt': 'agency_name,agency_timezone\nTown,Europe/Paris',
  'stops.txt': `stop_id,stop_name,parent_station,location_type
S,Lycée Hélène-Boucher,,1
Q,Quai A,S,0
END,Gare,,`,
  'routes.txt':
    'route_id,route_short_name,route_type,route_color,route_text_color\nR,9,3,2DA3DD,FFFFFF',
  'trips.txt': 'route_id,service_id,trip_id,trip_headsign\nR,DAY,T1,Gare\nR,DAY,T2,Gare',
  'stop_times.txt': `trip_id,departure_time,stop_id,stop_sequence
T1,12:30:00,Q,1
T1,12:40:00,END,2
T2,25:10:00,Q,1
T2,25:20:00,END,2`,
  'calendar_dates.txt': 'service_id,date,exception_type\nDAY,20261001,1\nDAY,20261002,1',
}

class LocalReader extends NetworkReader {
  constructor(
    private content: Buffer,
    private before?: () => Promise<unknown>
  ) {
    super()
  }

  protected async download(_url: string, path: string) {
    await this.before?.()
    await writeFile(path, this.content)
  }
}

const read = (id: string, files: Record<string, string> = TIMETABLE) =>
  new LocalReader(pack(files)).read(id)

async function setup(client: ApiClient) {
  const { browser } = await signInStaff(client, 'management')
  const add = (resourceId: string) => dataOf(browser, 'POST', NETWORKS, { resourceId })
  const list = async () => {
    const { networks } = await dataOf(browser, 'GET', SETTING)
    return networks
  }
  const find = async (id: string, search: string) => {
    const { stations } = await dataOf(
      browser,
      'GET',
      `${NETWORKS}/${id}/stations?search=${encodeURIComponent(search)}`
    )
    return stations
  }
  const choose = (id: string, stationIds: string[]) =>
    codeOf(browser, 'PUT', `${NETWORKS}/${id}/stations`, { stationIds })
  const follow = async () => {
    const { id } = await add('12')
    await read(id)
    const [station] = await find(id, 'lycee')
    await choose(id, [station.id])
    await read(id)
    return { id, station }
  }
  const board = async (stationIds: string[], at: string) =>
    departures.read(await departures.check({ stationIds }), {
      now: DateTime.fromISO(at),
      school: await SchoolDay.read(),
      messages: [],
    })
  return { browser, add, list, find, choose, follow, board }
}

test.group('Transit networks', (group) => {
  group.each.setup(() => testUtils.db().truncate())
  group.each.setup(() => {
    const { download } = catalogue
    catalogue.download = async () => Buffer.from(JSON.stringify(DATASETS))
    return () => {
      catalogue.download = download
    }
  })
  onSchoolDay(group)

  test('are found in the national catalogue', async ({ client, assert }) => {
    const { browser } = await setup(client)
    const search = (text: string) =>
      dataOf(browser, 'GET', `${SETTING}/catalogue?search=${encodeURIComponent(text)}`)
    assert.deepEqual(await search('reseau MARSAN'), {
      networks: [
        {
          resourceId: '12',
          name: 'Réseau de Mont-de-Marsan',
          detail: null,
          hasLiveTimes: false,
        },
      ],
    })
    const { networks } = await search('bordeaux')
    assert.deepEqual(
      networks.map((one: any) => [one.detail, one.hasLiveTimes]),
      [
        ['Bus', true],
        ['Tram', true],
      ]
    )
  })

  test('show their next departures once a station is chosen', async ({ client, assert }) => {
    const { list, follow, board } = await setup(client)
    const { station } = await follow()
    const [network] = await list()
    assert.containsSubset(network, {
      ...{ name: 'Réseau de Mont-de-Marsan', state: 'ready', validUntil: '2026-10-02' },
      stations: [{ id: station.id, name: 'Lycée Hélène-Boucher' }],
    })
    assert.deepEqual(await board([station.id], '2026-10-01T10:00:00Z'), {
      kind: 'departures',
      isAvailable: true,
      sources: ['Réseau de Mont-de-Marsan'],
      departures: [
        {
          ...{ station: 'Lycée Hélène-Boucher', line: '9', destination: 'Gare' },
          ...{ mode: 'other', color: '#2da3dd', textColor: '#ffffff' },
          ...{ at: '2026-10-01T10:30:00.000Z', isLive: false, notice: null },
        },
      ],
    })
  })

  test('are shown by a display that was set for them', async ({ client, assert }) => {
    const { browser, follow } = await setup(client)
    const { station } = await follow()
    const display = await linkDisplay(client, browser)
    const settings = { stationIds: [station.id] }
    await display.save([pageOf({ kind: 'departures', settings })])
    const { pages } = await display.read()
    const [{ kind, isAvailable, sources }] = pages[0].panels
    assert.deepEqual(
      { kind, isAvailable, sources },
      { kind: 'departures', isAvailable: true, sources: ['Réseau de Mont-de-Marsan'] }
    )
  })

  test('are told longer in advance for a train', async ({ client, assert }) => {
    const { add, choose, find, board } = await setup(client)
    const { id } = await add('12')
    const files = (type: string) => ({
      ...TIMETABLE,
      'routes.txt': `route_id,route_short_name,route_type\nR,9,${type}`,
    })
    await read(id, files('2'))
    const [station] = await find(id, 'lycee')
    await choose(id, [station.id])
    await read(id, files('2'))
    const count = async () => {
      const { departures: shown } = await board([station.id], '2026-10-01T05:30:00Z')
      return shown.length
    }
    assert.equal(await count(), 1)
    await read(id, files('3'))
    assert.equal(await count(), 0)
  })

  test('keep the departures of the night on the day before', async ({ client, assert }) => {
    const { follow, board } = await setup(client)
    const { station } = await follow()
    const content = await board([station.id], '2026-10-01T22:30:00Z')
    assert.deepEqual(
      content.departures.map(({ at }) => at),
      ['2026-10-01T23:10:00.000Z']
    )
  })

  test('say so when their timetable is over', async ({ client, assert }) => {
    const { follow, board } = await setup(client)
    const { station } = await follow()
    const content = await board([station.id], '2026-10-03T10:00:00Z')
    assert.isFalse(content.isAvailable)
    assert.isEmpty(content.departures)
    assert.isFalse(departures.isEmpty(content))
  })

  test('keep the former timetable when a new one is broken', async ({ client, assert }) => {
    const { list, follow } = await setup(client)
    const { id, station } = await follow()
    const { 'stop_times.txt': _, ...broken } = TIMETABLE
    await assert.rejects(() => read(id, broken))
    const [network] = await list()
    assert.equal(network.state, 'failed')
    assert.deepEqual(network.stations, [{ id: station.id, name: station.name }])
    assert.lengthOf(await TransitDeparture.all(), 2)
  })

  test('wait for the next reading when the choice changes meanwhile', async ({
    client,
    assert,
  }) => {
    const { list, follow, find, choose } = await setup(client)
    const { id } = await follow()
    const [end] = await find(id, 'gare')
    const change = () => choose(id, [end.id])
    await new LocalReader(pack(TIMETABLE), change).read(id)
    const [awaited] = await list()
    assert.equal(awaited.state, 'reading')
    await read(id)
    const [network] = await list()
    assert.equal(network.state, 'ready')
    assert.isEmpty(await TransitDeparture.all())
  })

  test('say so when nothing new was read for a month', async ({ client, assert }) => {
    const { follow, board } = await setup(client)
    const { id, station } = await follow()
    await TransitNetwork.query().where({ id }).update({ validUntil: '2027-07-02' })
    const content = await board([station.id], '2026-11-02T10:00:00Z')
    assert.isFalse(content.isAvailable)
  })

  test('tell when they could never be read', async ({ client, assert }) => {
    const { add, list } = await setup(client)
    const { id } = await add('12')
    const [awaited] = await list()
    assert.equal(awaited.state, 'reading')
    await assert.rejects(() => read(id, {}))
    const [failed] = await list()
    assert.equal(failed.state, 'failed')
  })

  test('keep a chosen station that the file has lost', async ({ client, assert }) => {
    const { follow, list, find } = await setup(client)
    const { id } = await follow()
    await read(id, {
      ...TIMETABLE,
      'stops.txt': 'stop_id,stop_name\nQ,Autre\nEND,Terminus',
    })
    const [network] = await list()
    assert.deepEqual(
      network.stations.map(({ name }: any) => name),
      ['Lycée Hélène-Boucher']
    )
    assert.isEmpty(await find(id, 'gare'))
    assert.lengthOf(await find(id, 'terminus'), 1)
  })

  test('stay within the limits of the school', async ({ client, assert }) => {
    const { browser, add, choose, follow } = await setup(client)
    const { id } = await follow()
    const refused = (body: object) => codeOf(browser, 'POST', NETWORKS, body)
    assert.equal(await refused({ resourceId: '12' }), 'E_NETWORK_KNOWN')
    assert.equal(await refused({ resourceId: '11' }), 'E_NETWORK_NOT_FOUND')
    await add('21')
    const { id: other } = await add('22')
    const [{ id: station }] = await TransitNetwork.query()
      .where({ id })
      .preload('stations')
      .then(([network]) => network.stations)
    assert.equal(await choose(other, [station]), 'E_STATION_NOT_FOUND')
    await codeOf(browser, 'DELETE', `${NETWORKS}/${id}`)
    assert.isEmpty(await TransitDeparture.all())
  })

  test('are changed by those who manage the school only', async ({ client, assert }) => {
    const { browser } = await signInStaff(client, 'school_life')
    assert.equal(await codeOf(browser, 'POST', NETWORKS, { resourceId: '12' }), 'E_RIGHT_MISSING')
    assert.equal(
      await codeOf(browser, 'GET', `${SETTING}/catalogue?search=bordeaux`),
      'E_RIGHT_MISSING'
    )
  })
})
