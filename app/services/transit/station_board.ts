import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import TransitStation from '#models/transit_station'
import type { TransitAlert } from '#services/transit/live_feed'
import { readLive } from '#services/transit/live_times'
import {
  listNextDepartures,
  type NextDeparture,
  type PlannedDeparture,
} from '#services/transit/next_departures'

const AHEAD_SECONDS = 3 * 3600

/**
 * A bus this late is still awaited at its stop
 */
const LATE_SECONDS = 3600
const DAY_SECONDS = 86_400
const MOST_SHOWN = 12

/**
 * A departure as a display shows it
 */
export interface ShownDeparture {
  station: string
  line: string
  destination: string
  at: string
  isLive: boolean
  notice: string | null
}

export interface StationBoard {
  /**
   * False when no timetable covers today: a display never shows an old one
   */
  isAvailable: boolean
  sources: string[]
  departures: ShownDeparture[]
}

interface Row {
  station_id: string
  stop_code: string
  trip_code: string | null
  route_code: string
  sequence: number
  seconds: number
  line: string
  destination: string
  day: string
}

/**
 * Departures near this moment. Those after midnight belong to the service of the day before, so
 * that two days are read.
 */
async function readPlanned(networkId: string, stationIds: string[], now: DateTime) {
  const seconds = now.diff(now.startOf('day'), 'seconds').seconds
  const read = (day: DateTime, offset: number): Promise<Row[]> =>
    db
      .from('transit_departures as departures')
      .join('transit_service_days as days', (join) =>
        join
          .on('days.service_code', 'departures.service_code')
          .andOnVal('days.network_id', networkId)
          .andOnVal('days.day', day.toISODate()!)
      )
      .whereIn('departures.station_id', stationIds)
      .whereBetween('departures.seconds', [
        Math.floor(seconds + offset - LATE_SECONDS),
        Math.ceil(seconds + offset + AHEAD_SECONDS),
      ])
      .select('departures.*')
      .then((rows: Row[]) => rows.map((row) => ({ ...row, day: day.toISODate()! })))
  const found = await Promise.all([read(now, 0), read(now.minus({ days: 1 }), DAY_SECONDS)])
  return found.flat()
}

const isNow = ({ periods }: TransitAlert, now: DateTime) =>
  periods.length === 0 ||
  periods.some(
    ({ from, until }) =>
      (from === null || from <= now.toSeconds()) && (until === null || now.toSeconds() < until)
  )

function noticeOf({ routeId, stopId }: NextDeparture, alerts: TransitAlert[]) {
  const concerned = alerts.find(
    ({ routeIds, stopIds }) => stopIds.includes(stopId) || routeIds.includes(routeId)
  )
  return concerned?.text ?? null
}

/**
 * Reads what leaves next from these stations, whatever their network
 */
export async function readBoard(stationIds: string[], now: DateTime): Promise<StationBoard> {
  const stations = await TransitStation.query()
    .whereIn('id', stationIds)
    .where({ isChosen: true })
    .preload('network')
  const departures: (ShownDeparture & { moment: number })[] = []
  const sources = new Set<string>()
  let isAvailable = false

  for (const own of Map.groupBy(stations, ({ networkId }) => networkId).values()) {
    const { network } = own[0]
    const zone = network.zone ?? 'Europe/Paris'
    const here = now.setZone(zone)
    const isCovered = network.validUntil !== null && here.toISODate()! <= network.validUntil
    if (!isCovered) continue
    isAvailable = true
    sources.add(network.name)

    const rows = await readPlanned(
      network.id,
      own.map(({ id }) => id),
      here
    )
    const nameOf = new Map(own.map(({ id, name }) => [id, name]))
    const stationOf = new Map(rows.map((row) => [row.stop_code, nameOf.get(row.station_id)!]))
    const planned = rows.map((row): PlannedDeparture => ({
      ...{ stopId: row.stop_code, tripId: row.trip_code, routeId: row.route_code },
      ...{ sequence: row.sequence, seconds: row.seconds, day: row.day },
      ...{ line: row.line, destination: row.destination },
    }))
    const { trips, alerts } = readLive(network)
    const active = alerts.filter((one) => isNow(one, now))
    for (const next of listNextDepartures(planned, { now: here, zone, trips })) {
      departures.push({
        station: stationOf.get(next.stopId)!,
        line: next.line,
        destination: next.destination,
        at: next.at.toUTC().startOf('minute').toISO()!,
        isLive: next.isLive,
        notice: noticeOf(next, active),
        moment: next.at.toMillis(),
      })
    }
  }
  return {
    isAvailable,
    sources: [...sources].toSorted((one, other) => one.localeCompare(other, 'fr')),
    departures: departures
      .toSorted((one, other) => one.moment - other.moment)
      .slice(0, MOST_SHOWN)
      .map(({ moment: _, ...shown }) => shown),
  }
}
