import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import TransitDeparture from '#models/transit_departure'
import TransitNetwork from '#models/transit_network'
import TransitStation from '#models/transit_station'
import { bulkInsert } from '#services/bulk_insert'
import { today } from '#services/calendar'
import { savePublicFile } from '#services/public_fetch'
import {
  readDepartures,
  readStations,
  type Station,
  type Timetable,
} from '#services/transit/timetable_reader'

const LIMITS = { timeoutMs: 3 * 60_000, mostBytes: 200 * 1024 * 1024 }

/**
 * Days kept in advance: a network whose file can no longer be read is still shown for a while
 */
export const DAYS_AHEAD = 30
const ROWS_PER_QUERY = 1000

/**
 * Keeps the stations of the file, and those that the school chose even when the file has lost them:
 * they may come back.
 */
async function saveStations(
  networkId: string,
  stations: Station[],
  trx: TransactionClientContract
) {
  const now = new Date()
  const rows = stations.map(({ id: code, name, latitude, longitude }) => ({
    ...{ id: randomUUID(), network_id: networkId, code, name, latitude, longitude },
    ...{ created_at: now, updated_at: now },
  }))
  for (let start = 0; start < rows.length; start += ROWS_PER_QUERY) {
    await trx
      .knexQuery()
      .table('transit_stations')
      .insert(rows.slice(start, start + ROWS_PER_QUERY))
      .onConflict(['network_id', 'code'])
      .merge(['name', 'latitude', 'longitude', 'updated_at'])
  }
  await TransitStation.query({ client: trx })
    .where({ networkId, isChosen: false })
    .where('updatedAt', '<', now)
    .delete()
}

async function saveDepartures(
  networkId: string,
  { departures, days }: Timetable,
  chosen: TransitStation[],
  trx: TransactionClientContract
) {
  await trx
    .from('transit_departures')
    .whereIn('station_id', (query) =>
      query.from('transit_stations').select('id').where('network_id', networkId)
    )
    .delete()
  await trx.from('transit_service_days').where('network_id', networkId).delete()

  const idOf = new Map(chosen.map(({ id, code }) => [code, id]))
  await bulkInsert(
    TransitDeparture,
    departures.map((one) => ({
      id: randomUUID(),
      stationId: idOf.get(one.stationId)!,
      stopCode: one.stopId,
      tripCode: one.tripId,
      routeCode: one.routeId,
      serviceCode: one.serviceId,
      sequence: one.sequence,
      seconds: one.seconds,
      line: one.line,
      mode: one.mode,
      color: one.color,
      textColor: one.textColor,
      destination: one.destination,
    })),
    trx
  )
  const rows = days.map(({ serviceId, day }) => ({
    ...{ network_id: networkId, service_code: serviceId, day },
  }))
  for (let start = 0; start < rows.length; start += ROWS_PER_QUERY) {
    await trx.table('transit_service_days').multiInsert(rows.slice(start, start + ROWS_PER_QUERY))
  }
}

/**
 * Downloads the timetables of a network, and replaces the former ones in one go. When they cannot
 * be read, the former ones stay.
 */
export default class NetworkReader {
  /**
   * Readings follow each other: a large file takes a good part of the memory of the worker
   */
  private static former: Promise<unknown> = Promise.resolve()

  protected download(url: string, path: string) {
    return savePublicFile(url, path, LIMITS)
  }

  async read(networkId: string) {
    const reading = NetworkReader.former.then(() => this.readNow(networkId))
    NetworkReader.former = reading.catch(() => {})
    return reading
  }

  private async readNow(networkId: string) {
    const network = await TransitNetwork.find(networkId)
    if (!network) return
    const startedAt = DateTime.now()
    const folder = await mkdtemp(join(tmpdir(), 'gadia-transit-'))
    try {
      const path = join(folder, 'timetable.zip')
      await this.download(network.timetableUrl, path)
      const stations = await readStations(path)
      const chosen = await TransitStation.query().where({ networkId, isChosen: true })
      const day = DateTime.fromISO(today())
      const timetable = await readDepartures(
        path,
        chosen.map(({ code }) => code),
        {
          from: day.minus({ days: 1 }).toISODate()!,
          to: day.plus({ days: DAYS_AHEAD }).toISODate()!,
        }
      )
      await this.save(network, stations, timetable, chosen, startedAt)
    } catch (error) {
      await TransitNetwork.query()
        .where({ id: networkId, requestedAt: network.requestedAt })
        .update({ failedAt: DateTime.max(startedAt, network.requestedAt) })
      throw error
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  }

  /**
   * A choice made during the reading, or another reading that ended before, makes this one useless:
   * the job of that choice brings what is missing.
   */
  private async save(
    { id, requestedAt, readAt }: TransitNetwork,
    stations: Station[],
    timetable: Timetable,
    chosen: TransitStation[],
    startedAt: DateTime
  ) {
    await db.transaction(async (trx) => {
      const network = await TransitNetwork.query({ client: trx }).where({ id }).forUpdate().first()
      const isLate =
        network?.requestedAt.toMillis() !== requestedAt.toMillis() ||
        network?.readAt?.toMillis() !== readAt?.toMillis()
      if (!network || isLate) return
      await saveStations(id, stations, trx)
      await saveDepartures(id, timetable, chosen, trx)
      const { validUntil, zone } = timetable
      const read = DateTime.max(startedAt, requestedAt)
      await network.merge({ validUntil, zone, readAt: read, failedAt: null }).save()
    })
  }
}
