import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type TransitNetwork from '#models/transit_network'
import TransitStation from '#models/transit_station'
import type { TransitAlert } from '#services/transit/live_feed'
import { readLive } from '#services/transit/live_times'
import { DAYS_AHEAD } from '#services/transit/network_reader'
import {
  listNextDepartures,
  type NextDeparture,
  type PlannedDeparture,
} from '#services/transit/next_departures'
import type { LineMode, LineSign } from '#services/transit/timetable_reader'

const AHEAD_SECONDS = 3 * 3600

/**
 * A small station has a few trains a day
 */
const TRAIN_AHEAD_SECONDS = 6 * 3600

/**
 * A bus or a train this late is still awaited
 */
const LATE_SECONDS = 2 * 3600
const HALF_A_DAY = 12 * 3600

/**
 * The buses of the night belong to the day before
 */
const END_OF_NIGHT = 6
const MOST_SHOWN = 12

/**
 * A departure as a display shows it
 */
export interface ShownDeparture extends LineSign {
  station: string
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
  mode: LineMode
  color: string | null
  text_color: string | null
  destination: string
  day: string
}

/**
 * Departures near this moment. Those after midnight belong to the service of the day before, so
 * that two days are read.
 */
async function readPlanned(networkId: string, stationIds: string[], now: DateTime) {
  const read = (day: DateTime): Promise<Row[]> => {
    const seconds = now.diff(day.set({ hour: 12 }).startOf('hour'), 'seconds').seconds + HALF_A_DAY
    return db
      .from('transit_departures as departures')
      .join('transit_service_days as days', (join) =>
        join
          .on('days.service_code', 'departures.service_code')
          .andOnVal('days.network_id', networkId)
          .andOnVal('days.day', day.toISODate()!)
      )
      .whereIn('departures.station_id', stationIds)
      .whereBetween('departures.seconds', [
        Math.floor(seconds - LATE_SECONDS),
        Math.ceil(seconds + TRAIN_AHEAD_SECONDS),
      ])
      .where((query) =>
        query
          .where('departures.mode', 'train')
          .orWhere('departures.seconds', '<=', Math.ceil(seconds + AHEAD_SECONDS))
      )
      .select('departures.*')
      .then((rows: Row[]) => rows.map((row) => ({ ...row, day: day.toISODate()! })))
  }
  const found = await Promise.all([read(now), read(now.minus({ days: 1 }))])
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
 * Whether what is kept says something of this moment: the network describes it, and its file was read
 * lately enough
 */
function isCovered({ validUntil, readAt }: TransitNetwork, now: DateTime) {
  if (!validUntil || !readAt) return false
  const day = now.minus({ hours: END_OF_NIGHT }).toISODate()!
  return day <= validUntil && now < readAt.plus({ days: DAYS_AHEAD })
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
    if (!isCovered(network, here)) continue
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
      line: row.line,
      mode: row.mode,
      color: row.color,
      textColor: row.text_color,
      destination: row.destination,
    }))
    const { trips, alerts } = readLive(network)
    const active = alerts.filter((one) => isNow(one, now))
    for (const next of listNextDepartures(planned, { now: here, zone, trips })) {
      departures.push({
        station: stationOf.get(next.stopId)!,
        line: next.line,
        mode: next.mode,
        color: next.color,
        textColor: next.textColor,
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
