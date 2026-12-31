import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from '@japa/runner'
import {
  readDepartures,
  readStations,
  TimetableUnreadable,
} from '#services/transit/timetable_reader'
import { pack } from '#tests/helpers/archives'

const NETWORK = {
  'agency.txt': 'agency_name,agency_timezone\nTown,Europe/Paris',
  'stops.txt': `\uFEFFstop_id,stop_name,stop_lat,stop_lon,location_type,parent_station
S1,"Lycée, entrée",44.8,-0.5,1,
Q1,Lycée quai A,44.8,-0.5,0,S1
Q2,Lycée quai B,44.8,-0.5,,S1
ALONE,Mairie,44.9,-0.6,,
E1,Une porte,44.8,-0.5,2,S1`,
  'routes.txt': `route_id,route_short_name,route_long_name,route_type,route_color,route_text_color
R1,A,Ligne A,0,E50040,FFFFFF
R2,,Navette,3,,`,
  'trips.txt': `route_id,service_id,trip_id,trip_headsign
R1,WEEK,T1,Gare
R2,SPECIAL,T2,`,
  'stop_times.txt': `trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type
T1,07:59:00,08:00:00,Q1,1,0
T1,08:10:00,08:10:00,ALONE,2,1
T1,08:20:00,08:20:00,Q2,3,0
T2,25:05:00,25:05:30,Q2,7,
T2,25:15:00,25:15:00,ALONE,9,`,
  'calendar.txt': `service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date
WEEK,1,1,1,1,1,0,0,20270104,20270115`,
  'calendar_dates.txt': `service_id,date,exception_type
WEEK,20270106,2
SPECIAL,20270109,1`,
}

const folder = mkdtempSync(join(tmpdir(), 'gadia-'))
process.on('exit', () => rmSync(folder, { recursive: true }))
let count = 0

function save(content: Buffer) {
  const path = join(folder, `${count++}.zip`)
  writeFileSync(path, content)
  return path
}
const zip = (files: Record<string, string>) => save(pack(files))

const PERIOD = { from: '2027-01-04', to: '2027-01-10' }
const failure = (promise: Promise<unknown>) => promise.catch((error) => error)

test.group('Stations of a network', () => {
  test('gather their platforms, and leave out their doors', async ({ assert }) => {
    assert.deepEqual(await readStations(zip(NETWORK)), [
      { id: 'ALONE', name: 'Mairie', latitude: 44.9, longitude: -0.6 },
      { id: 'S1', name: 'Lycée, entrée', latitude: 44.8, longitude: -0.5 },
    ])
  })

  test('with one name are one place when they are close', async ({ assert }) => {
    const stops = `stop_id,stop_name,stop_lat,stop_lon
BUS,Mairie,44.8000,-0.5000
TRAM,Mairie,44.8020,-0.5000
FAR,Mairie,44.8500,-0.5000`
    const hours = `trip_id,departure_time,stop_id,stop_sequence
T1,08:00:00,TRAM,1
T1,08:10:00,BUS,2
T1,08:20:00,FAR,3`
    const path = zip({ ...NETWORK, 'stops.txt': stops, 'stop_times.txt': hours })
    const stations = await readStations(path)
    assert.deepEqual(
      stations.map(({ id }) => id),
      ['BUS', 'FAR']
    )
    const { departures } = await readDepartures(path, ['BUS'], PERIOD)
    assert.deepEqual(
      departures.map(({ stationId, stopId }) => [stationId, stopId]),
      [
        ['BUS', 'TRAM'],
        ['BUS', 'BUS'],
      ]
    )
  })
})

test.group('Departures of a network', () => {
  test('are those where one can get in, on every platform', async ({ assert }) => {
    const { departures } = await readDepartures(zip(NETWORK), ['S1', 'ALONE'], PERIOD)
    assert.deepEqual(departures, [
      {
        ...{ stationId: 'S1', stopId: 'Q1', tripId: 'T1', routeId: 'R1', serviceId: 'WEEK' },
        ...{ sequence: 1, seconds: 28_800, line: 'A', destination: 'Gare' },
        ...{ mode: 'tram', color: '#e50040', textColor: '#ffffff' },
      },
      {
        ...{ stationId: 'S1', stopId: 'Q2', tripId: 'T2', routeId: 'R2', serviceId: 'SPECIAL' },
        ...{ sequence: 7, seconds: 90_330, line: 'Navette', destination: 'Mairie' },
        ...{ mode: 'other', color: null, textColor: null },
      },
    ])
  })

  test('are read in spite of a quote that is out of place', async ({ assert }) => {
    const trips = NETWORK['trips.txt'].replace('Gare', '"Gare" TER')
    const { departures } = await readDepartures(
      zip({ ...NETWORK, 'trips.txt': trips }),
      ['S1'],
      PERIOD
    )
    assert.lengthOf(departures, 2)
    assert.include(departures[0].destination, 'Gare')
  })

  test('have the sign of their line: {type}, {color}')
    .with([
      { type: '1', color: '2DA3DD,', sign: ['metro', '#2da3dd', '#000000'] },
      { type: '2', color: '3E844C,FFFFFF', sign: ['train', '#3e844c', '#ffffff'] },
      { type: '900', color: 'ffffff,000000', sign: ['tram', null, null] },
      { type: '', color: 'red,white', sign: ['other', null, null] },
    ])
    .run(async ({ assert }, { type, color, sign }) => {
      const routes = NETWORK['routes.txt'].replace('0,E50040,FFFFFF', `${type},${color}`)
      const files = { ...NETWORK, 'routes.txt': routes }
      const { departures } = await readDepartures(zip(files), ['S1'], PERIOD)
      const [first] = departures
      assert.deepEqual([first.mode, first.color, first.textColor], sign)
    })

  test('are only those of the chosen stations', async ({ assert }) => {
    const { departures } = await readDepartures(zip(NETWORK), ['ALONE'], PERIOD)
    assert.isEmpty(departures)
  })

  test('run on the days of the calendar and of its exceptions', async ({ assert }) => {
    const { days, validUntil } = await readDepartures(zip(NETWORK), ['S1'], PERIOD)
    assert.deepEqual(days, [
      { serviceId: 'WEEK', day: '2027-01-04' },
      { serviceId: 'WEEK', day: '2027-01-05' },
      { serviceId: 'WEEK', day: '2027-01-07' },
      { serviceId: 'WEEK', day: '2027-01-08' },
      { serviceId: 'SPECIAL', day: '2027-01-09' },
    ])
    assert.equal(validUntil, '2027-01-15')
  })

  test('name their last stop when the network only writes {$self}')
    .with(['886251', 'Retour', 'L02-A01'])
    .run(async ({ assert }, code) => {
      const trips = NETWORK['trips.txt'].replace('Gare', code)
      const { departures } = await readDepartures(
        zip({ ...NETWORK, 'trips.txt': trips }),
        ['S1'],
        PERIOD
      )
      assert.equal(departures[0].destination, 'Lycée quai B')
    })

  test('without an hour are placed between the stops that have one', async ({ assert }) => {
    const hours = `trip_id,departure_time,stop_id,stop_sequence
T1,08:20:00,Q2,5
T1,,Q1,2
T1,08:00:00,ALONE,1`
    const files = { ...NETWORK, 'stop_times.txt': hours }
    const { departures } = await readDepartures(zip(files), ['S1'], PERIOD)
    assert.deepEqual(
      departures.map(({ stopId, seconds }) => [stopId, seconds]),
      [['Q1', 8 * 3600 + 5 * 60]]
    )
  })

  test('that come every few minutes have each their hour', async ({ assert }) => {
    const hours = `trip_id,departure_time,stop_id,stop_sequence
T1,00:00:00,ALONE,1
T1,00:03:00,Q1,2
T1,00:09:00,Q2,3`
    const often = 'trip_id,start_time,end_time,headway_secs\nT1,07:00:00,07:30:00,600'
    const files = { ...NETWORK, 'stop_times.txt': hours, 'frequencies.txt': often }
    const { departures } = await readDepartures(zip(files), ['S1'], PERIOD)
    assert.deepEqual(
      departures.map(({ tripId, seconds }) => [tripId, seconds / 60]),
      [
        [null, 423],
        [null, 433],
        [null, 443],
      ]
    )
  })

  test('can have exceptions only', async ({ assert }) => {
    const { 'calendar.txt': _, ...files } = NETWORK
    const { days, validUntil } = await readDepartures(zip(files), ['S1'], PERIOD)
    assert.deepEqual(days, [{ serviceId: 'SPECIAL', day: '2027-01-09' }])
    assert.equal(validUntil, '2027-01-09')
  })

  test('refuse a file that is {name}')
    .with([
      { name: 'not an archive', content: save(Buffer.from('<html>')) },
      { name: 'without its stops', content: zip({ 'routes.txt': 'route_id\nR1' }) },
      {
        name: 'without the hours',
        content: zip({ ...NETWORK, 'stop_times.txt': 'trip_id,stop_id\nT1,Q1' }),
      },
      {
        name: 'said to run without any pause',
        content: zip({
          ...NETWORK,
          'frequencies.txt': 'trip_id,start_time,end_time,headway_secs\nT1,07:00:00,09:00:00,0',
        }),
      },
      {
        name: 'said to run without end',
        content: zip({
          ...NETWORK,
          'frequencies.txt': `trip_id,start_time,end_time,headway_secs
${'T1,00:00:00,999:00:00,30\n'.repeat(5)}`,
        }),
      },
      { name: 'cut', content: save(pack(NETWORK).subarray(0, 300)) },
    ])
    .run(async ({ assert }, { content }) => {
      const error = await failure(readDepartures(content, ['S1'], PERIOD))
      assert.instanceOf(error, TimetableUnreadable)
    })
})
