import { once } from 'node:events'
import { promisify } from 'node:util'
import { parse } from 'csv-parse'
import { DateTime } from 'luxon'
import { type Entry, open as openZip, type Options, type ZipFile } from 'yauzl'

/**
 * Reader of GTFS, the format of the timetables of the transit networks: an archive of CSV files.
 * The one of a large town has millions of lines, so that they are read one after another, and only
 * what the school chose is kept.
 */

export class TimetableUnreadable extends Error {}

export interface Station {
  id: string
  name: string
  latitude: number
  longitude: number
}

/**
 * A tram and a metro have their own sign in most towns. A train is awaited for longer than the
 * others, and by its hour.
 */
export type LineMode = 'tram' | 'metro' | 'train' | 'other'

/**
 * How the network draws a line. The colours are such as "#e50040", or null when it gives none.
 */
export interface LineSign {
  line: string
  mode: LineMode
  color: string | null
  textColor: string | null
}

export interface Departure extends LineSign {
  stationId: string

  /**
   * The platform. The live feed names it, not the station.
   */
  stopId: string

  /**
   * Null for a trip that runs "every ten minutes": the live feed cannot tell one from the next
   */
  tripId: string | null
  routeId: string
  serviceId: string
  sequence: number

  /**
   * Since the start of the day of service. Past midnight, it is more than a day.
   */
  seconds: number
  destination: string
}

export interface Timetable {
  departures: Departure[]
  days: { serviceId: string; day: string }[]

  /**
   * Last day that the network describes, or null when it describes none
   */
  validUntil: string | null

  /**
   * Zone of the hours, such as "Europe/Paris"
   */
  zone: string
}

type Row = Record<string, string | undefined>

const MOST_BYTES = 2 * 1024 ** 3
const MOST_FILES = 60
const MOST_DEPARTURES = 200_000
const MOST_STOPS = 200_000
const MOST_TRIPS = 2_000_000

/**
 * Beyond this many places with one name, they are no longer told apart nor gathered
 */
const MOST_NAMESAKES = 300

const LONGEST_NAME = 120
const LONGEST_LINE_NAME = 20
const LONGEST_LINE = 100_000
const SHORTEST_HEADWAY = 30

const STATION = '1'
const PLACES_TO_BOARD = new Set(['', '0', '4'])
const NO_PICKUP = '1'
const ADDED = '1'
const REMOVED = '2'
const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']

const openArchive = promisify<string, Options, ZipFile>(openZip)

/**
 * Files of an archive, by name. Some networks put them in a folder.
 */
async function listEntries(archive: ZipFile): Promise<Map<string, Entry>> {
  if (archive.entryCount > MOST_FILES) throw new TimetableUnreadable('Too many files')
  const entries = new Map<string, Entry>()
  archive.on('entry', (entry: Entry) => {
    entries.set(entry.fileName.split('/').at(-1)!, entry)
    archive.readEntry()
  })
  const ended = once(archive, 'end')
  archive.readEntry()
  await ended
  return entries
}

class Archive {
  private left = MOST_BYTES

  private constructor(
    private readonly archive: ZipFile,
    private readonly entries: Map<string, Entry>
  ) {}

  static async open(path: string) {
    const archive = await openArchive(path, { lazyEntries: true, autoClose: false })
    try {
      return new Archive(archive, await listEntries(archive))
    } catch (error) {
      archive.close()
      throw error
    }
  }

  close() {
    this.archive.close()
  }

  has(name: string) {
    return this.entries.has(name)
  }

  /**
   * Gives the lines of a file with the wanted columns only, in the order of "columns"
   */
  async *lines(name: string, columns: string[], optional: string[] = []) {
    const entry = this.entries.get(name)
    if (!entry) throw new TimetableUnreadable(`${name} is missing`)
    const open = promisify(this.archive.openReadStream.bind(this.archive)) as (
      entry: Entry
    ) => Promise<NodeJS.ReadableStream>
    const source = await open(entry)
    const parser = parse({
      bom: true,
      relax_column_count: true,
      relax_quotes: true,
      max_record_size: LONGEST_LINE,
    })
    source.on('error', (error) => parser.destroy(error))
    source.on('data', (chunk: Buffer) => {
      this.left -= chunk.length
      if (this.left < 0) parser.destroy(new TimetableUnreadable('The file is too long'))
    })
    source.pipe(parser)

    let places: [string, number][] | null = null
    for await (const values of parser as AsyncIterable<string[]>) {
      if (!places) {
        const headers = values.map((value) => value.trim())
        const missing = columns.find((column) => !headers.includes(column))
        if (missing) throw new TimetableUnreadable(`${missing} is missing in ${name}`)
        places = [...columns, ...optional].map((column) => [column, headers.indexOf(column)])
        continue
      }
      const row: Row = {}
      for (const [column, place] of places) row[column] = values[place]?.trim()
      yield row
    }
  }
}

async function reading<Result>(
  path: string,
  read: (archive: Archive) => Promise<Result>
): Promise<Result> {
  let archive: Archive | null = null
  try {
    archive = await Archive.open(path)
    return await read(archive)
  } catch (error) {
    if (error instanceof TimetableUnreadable) throw error
    throw new TimetableUnreadable('This is not a timetable', { cause: error })
  } finally {
    archive?.close()
  }
}

const METRES_PER_DEGREE = 111_320
const SAME_PLACE_METRES = 400

function metresBetween(one: Station, other: Station) {
  const north = (one.latitude - other.latitude) * METRES_PER_DEGREE
  const width = Math.cos((one.latitude * Math.PI) / 180)
  const east = (one.longitude - other.longitude) * METRES_PER_DEGREE * width
  return Math.hypot(north, east)
}

/**
 * Large networks have several stations with one name on the same square, one for the tram and others
 * for the buses. Whoever waits there sees one place. Two towns can also share a name: those stay
 * apart. Tells the place of each station.
 */
function gatherPlaces(stations: Station[]) {
  const placeOf = new Map<string, Station>()
  const inOrder = stations.toSorted((one, other) => (one.id < other.id ? -1 : 1))
  for (const own of Map.groupBy(inOrder, ({ name }) => name).values()) {
    const places: Station[] = []
    for (const station of own) {
      const known =
        places.length < MOST_NAMESAKES &&
        places.find((place) => metresBetween(place, station) <= SAME_PLACE_METRES)
      if (!known) places.push(station)
      placeOf.set(station.id, known || station)
    }
  }
  return placeOf
}

interface Stops {
  stations: Station[]
  names: Map<string, string>

  /**
   * Station of each platform. A stop without platforms is its own station.
   */
  stationOf: Map<string, string>
}

async function readStops(archive: Archive): Promise<Stops> {
  const known = new Map<string, Station>()
  const parentOf = new Map<string, string>()
  const columns = ['stop_id', 'stop_name']
  const optional = ['stop_lat', 'stop_lon', 'location_type', 'parent_station']
  for await (const row of archive.lines('stops.txt', columns, optional)) {
    if (known.size === MOST_STOPS) throw new TimetableUnreadable('Too many stops')
    const { stop_id: id = '', location_type: kind = '' } = row
    const name = (row.stop_name ?? '').slice(0, LONGEST_NAME)
    const [latitude, longitude] = [Number(row.stop_lat || 0), Number(row.stop_lon || 0)]
    known.set(id, { id, name, latitude, longitude })
    if (PLACES_TO_BOARD.has(kind)) parentOf.set(id, row.parent_station || id)
    else if (kind === STATION) parentOf.set(id, id)
  }
  const stations = [...new Set(parentOf.values())].flatMap((id) => {
    const station = known.get(id)
    return station?.name ? [station] : []
  })
  const placeOf = gatherPlaces(stations)
  return {
    stations: [...new Set(placeOf.values())],
    names: new Map([...known].map(([id, { name }]) => [id, name])),
    stationOf: new Map(
      [...parentOf].map(([id, parent]) => [id, placeOf.get(parent)?.id ?? parent])
    ),
  }
}

/**
 * Reads where people can get in
 */
export function readStations(path: string): Promise<Station[]> {
  return reading(path, async (archive) => {
    const { stations } = await readStops(archive)
    return stations
  })
}

const dayOf = (text = '') => {
  if (!/^\d{8}$/.test(text)) throw new TimetableUnreadable('A day cannot be read')
  return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6)}`
}

/**
 * Null when the network does not give the hour at this stop
 */
function secondsOf(text = '') {
  const found = /^(\d{1,3}):(\d\d):(\d\d)$/.exec(text)
  if (!found) return null
  const [hours, minutes, seconds] = found.slice(1).map(Number)
  return hours * 3600 + minutes * 60 + seconds
}

function listDays({ from, to }: { from: string; to: string }) {
  const days: { day: string; weekday: string }[] = []
  for (let one = DateTime.fromISO(from); one.toISODate()! <= to; one = one.plus({ days: 1 })) {
    days.push({ day: one.toISODate()!, weekday: WEEKDAYS[one.weekday - 1] })
  }
  return days
}

/**
 * Days when each service runs, within the period. The exceptions add days to the calendar, or remove
 * some, and can also stand alone.
 */
async function readServiceDays(archive: Archive, period: { from: string; to: string }) {
  const daysOf = new Map<string, Set<string>>()
  const openDays = (id: string) => {
    const days = daysOf.get(id) ?? new Set<string>()
    daysOf.set(id, days)
    return days
  }
  const wanted = listDays(period)
  let validUntil: string | null = null
  const reach = (day: string) => {
    if (!validUntil || day > validUntil) validUntil = day
  }

  if (archive.has('calendar.txt')) {
    const columns = ['service_id', ...WEEKDAYS, 'start_date', 'end_date']
    for await (const row of archive.lines('calendar.txt', columns)) {
      const [start, end] = [dayOf(row.start_date), dayOf(row.end_date)]
      reach(end)
      const days = openDays(row.service_id!)
      for (const { day, weekday } of wanted) {
        if (start <= day && day <= end && row[weekday] === '1') days.add(day)
      }
    }
  }
  if (archive.has('calendar_dates.txt')) {
    const columns = ['service_id', 'date', 'exception_type']
    for await (const row of archive.lines('calendar_dates.txt', columns)) {
      const day = dayOf(row.date)
      if (row.exception_type === ADDED) reach(day)
      if (day < period.from || day > period.to) continue
      if (row.exception_type === ADDED) openDays(row.service_id!).add(day)
      if (row.exception_type === REMOVED) openDays(row.service_id!).delete(day)
    }
  }
  return { daysOf, validUntil }
}

/**
 * Some networks write the number of a train or "Aller" where the others name a place. Nobody at a
 * stop knows them.
 */
const namesPlace = (text: string) => /\p{L}{3}/u.test(text) && !/^(aller|retour)$/i.test(text)

interface Trip {
  routeId: string
  serviceId: string
  destination: string
}

/**
 * Only the trips that stop where the school chose: a large network has half a million of them
 */
async function readTrips(archive: Archive, wanted: Set<string>) {
  const trips = new Map<string, Trip>()
  const columns = ['route_id', 'service_id', 'trip_id']
  for await (const row of archive.lines('trips.txt', columns, ['trip_headsign'])) {
    if (!wanted.has(row.trip_id!)) continue
    trips.set(row.trip_id!, {
      routeId: row.route_id!,
      serviceId: row.service_id!,
      destination: row.trip_headsign ?? '',
    })
  }
  return trips
}

/**
 * The first numbers are those of the format, and the others those of its extension
 */
function modeOf(type = ''): LineMode {
  const number = Number(type || Number.NaN)
  if (number === 0 || number === 5 || (number >= 900 && number < 1000)) return 'tram'
  if (number === 1 || (number >= 400 && number < 500)) return 'metro'
  return number === 2 || (number >= 100 && number < 200) ? 'train' : 'other'
}

const colorOf = (text = '') => (/^[\da-f]{6}$/i.test(text) ? `#${text.toLowerCase()}` : null)

/**
 * White is what the format means by "no colour", and black goes with any other one
 */
function signOf(row: Row): LineSign {
  const name = row.route_short_name || row.route_long_name || ''
  const color = colorOf(row.route_color)
  const isPlain = color === null || color === '#ffffff'
  return {
    line: name.slice(0, LONGEST_LINE_NAME),
    mode: modeOf(row.route_type),
    color: isPlain ? null : color,
    textColor: isPlain ? null : (colorOf(row.route_text_color) ?? '#000000'),
  }
}

const UNKNOWN_LINE: LineSign = { line: '', mode: 'other', color: null, textColor: null }

async function readLines(archive: Archive) {
  const lines = new Map<string, LineSign>()
  const optional = [
    'route_short_name',
    'route_long_name',
    'route_type',
    'route_color',
    'route_text_color',
  ]
  for await (const row of archive.lines('routes.txt', ['route_id'], optional)) {
    lines.set(row.route_id!, signOf(row))
  }
  return lines
}

/**
 * Zone of the network. Every agency of a file has the same one.
 */
async function readZone(archive: Archive) {
  for await (const { agency_timezone: zone } of archive.lines('agency.txt', ['agency_timezone'])) {
    if (zone && DateTime.local({ zone }).isValid) return zone
  }
  throw new TimetableUnreadable('The zone of the hours is missing')
}

interface Hour {
  tripId: string
  stopId: string
  stationId: string
  sequence: number
  seconds: number | null
  towards: string
}

const HOUR_COLUMNS = ['trip_id', 'departure_time', 'stop_id', 'stop_sequence']

/**
 * Reads the hours of the chosen stations. The lines of a trip come in any order: its first and its
 * last stops are only known at the end of the file.
 */
async function readHours(archive: Archive, { stationOf }: Stops, stationIds: string[]) {
  const chosen = new Set(stationIds)
  const lastOf = new Map<string, { sequence: number; stopId: string }>()
  const startOf = new Map<string, number>()
  const kept: Hour[] = []
  const optional = ['stop_headsign', 'pickup_type']
  for await (const row of archive.lines('stop_times.txt', HOUR_COLUMNS, optional)) {
    const [tripId, stopId, sequence] = [row.trip_id!, row.stop_id!, Number(row.stop_sequence)]
    const last = lastOf.get(tripId)
    if (!last || sequence > last.sequence) lastOf.set(tripId, { sequence, stopId })
    if (lastOf.size > MOST_TRIPS) throw new TimetableUnreadable('Too many trips')
    const seconds = secondsOf(row.departure_time)
    if (seconds !== null) startOf.set(tripId, Math.min(seconds, startOf.get(tripId) ?? seconds))
    const stationId = stationOf.get(stopId)
    if (!stationId || !chosen.has(stationId) || row.pickup_type === NO_PICKUP) continue
    if (kept.length === MOST_DEPARTURES) throw new TimetableUnreadable('Too many departures')
    kept.push({ tripId, stopId, stationId, sequence, seconds, towards: row.stop_headsign ?? '' })
  }
  return { kept, lastOf, startOf }
}

type KnownHour = { sequence: number; seconds: number }

/**
 * Hour between the two nearest stops that have one, as if the bus kept the same pace
 */
function guessHour(sequence: number, known: KnownHour[]) {
  const before = known.findLast((one) => one.sequence < sequence)
  const after = known.find((one) => one.sequence > sequence)
  if (!before || !after) return null
  const part = (sequence - before.sequence) / (after.sequence - before.sequence)
  return Math.round(before.seconds + part * (after.seconds - before.seconds))
}

/**
 * Some networks only give the hour of the main stops. The file is read again for these trips only.
 */
async function completeHours(archive: Archive, hours: Hour[]) {
  const missing = new Set(hours.flatMap((one) => (one.seconds === null ? [one.tripId] : [])))
  const knownOf = new Map<string, KnownHour[]>()
  if (missing.size > 0) {
    for await (const row of archive.lines('stop_times.txt', HOUR_COLUMNS)) {
      const seconds = secondsOf(row.departure_time)
      if (seconds === null || !missing.has(row.trip_id!)) continue
      const known = knownOf.get(row.trip_id!) ?? []
      knownOf.set(row.trip_id!, known)
      known.push({ sequence: Number(row.stop_sequence), seconds })
    }
    for (const known of knownOf.values()) known.sort((one, other) => one.sequence - other.sequence)
  }
  return hours.flatMap((one) => {
    const seconds = one.seconds ?? guessHour(one.sequence, knownOf.get(one.tripId) ?? [])
    return seconds === null ? [] : [{ ...one, seconds }]
  })
}

/**
 * Starts of the trips that a network describes as "every ten minutes, from 7 to 9"
 */
async function readRepeatedStarts(archive: Archive, wanted: Set<string>) {
  const startsOf = new Map<string, number[]>()
  if (!archive.has('frequencies.txt')) return startsOf
  const columns = ['trip_id', 'start_time', 'end_time', 'headway_secs']
  let count = 0
  for await (const row of archive.lines('frequencies.txt', columns)) {
    const [from, until] = [secondsOf(row.start_time), secondsOf(row.end_time)]
    const step = Number(row.headway_secs)
    if (from === null || until === null || !(step >= SHORTEST_HEADWAY)) {
      throw new TimetableUnreadable('A frequency cannot be read')
    }
    const starts = startsOf.get(row.trip_id!) ?? []
    startsOf.set(row.trip_id!, starts)
    if (!wanted.has(row.trip_id!)) continue
    for (let start = from; start < until; start += step) {
      if (count++ === MOST_DEPARTURES) throw new TimetableUnreadable('Too many departures')
      starts.push(start)
    }
  }
  return startsOf
}

/**
 * Reads the departures of these stations, and the days of the period when they run. The end of a
 * trip is not a departure.
 */
export function readDepartures(
  path: string,
  stationIds: string[],
  period: { from: string; to: string }
): Promise<Timetable> {
  return reading(path, async (archive) => {
    const zone = await readZone(archive)
    const stops = await readStops(archive)
    const lines = await readLines(archive)
    const { daysOf, validUntil } = await readServiceDays(archive, period)
    const { kept, lastOf, startOf } = await readHours(archive, stops, stationIds)
    const wanted = new Set(kept.map(({ tripId }) => tripId))
    const trips = await readTrips(archive, wanted)
    const startsOf = await readRepeatedStarts(archive, wanted)

    const boarding = kept.filter(({ tripId, sequence }) => {
      const trip = trips.get(tripId)
      return trip && sequence < lastOf.get(tripId)!.sequence && daysOf.get(trip.serviceId)?.size
    })
    const timed = await completeHours(archive, boarding)
    const departures: Departure[] = []
    for (const { towards, tripId, seconds, ...place } of timed) {
      const { routeId, serviceId, destination } = trips.get(tripId)!
      const end = stops.names.get(lastOf.get(tripId)!.stopId)
      const shared = {
        ...place,
        routeId,
        serviceId,
        ...(lines.get(routeId) ?? UNKNOWN_LINE),
        destination: ([towards, destination].find(namesPlace) ?? end ?? '').slice(0, LONGEST_NAME),
      }
      const starts = startsOf.get(tripId)
      if (!starts) departures.push({ ...shared, tripId, seconds })
      const offset = seconds - startOf.get(tripId)!
      for (const start of starts ?? []) {
        departures.push({ ...shared, tripId: null, seconds: start + offset })
      }
      if (departures.length > MOST_DEPARTURES) throw new TimetableUnreadable('Too many departures')
    }
    const used = new Set(departures.map(({ serviceId }) => serviceId))
    const days = [...daysOf].flatMap(([serviceId, own]) =>
      used.has(serviceId) ? [...own].toSorted().map((day) => ({ serviceId, day })) : []
    )
    return { departures, days, validUntil, zone }
  })
}
