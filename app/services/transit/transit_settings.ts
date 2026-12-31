import { DateTime } from 'luxon'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Author } from '#contracts/logs'
import {
  NetworkKnown,
  NetworkNotFound,
  StationNotFound,
  TooManyNetworks,
  TooManyStations,
} from '#exceptions/transit_exceptions'
import ReadTimetableJob from '#jobs/read_timetable_job'
import TransitNetwork from '#models/transit_network'
import TransitStation from '#models/transit_station'
import { lockSchoolSettings } from '#services/school_identity'
import SecurityLog from '#services/security_log'
import type { CatalogueEntry } from '#services/transit/catalogue'
import { inTransaction } from '#services/queue_service'

export const MOST_NETWORKS = 3
export const MOST_STATIONS = 6
const MOST_FOUND = 30

/**
 * - reading: the file is awaited, for the first time or after a choice
 * - failed: the last reading did not work. What was read before is still shown.
 */
type NetworkState = 'reading' | 'ready' | 'failed'

function stateOf({ requestedAt, readAt, failedAt }: TransitNetwork): NetworkState {
  if (failedAt && failedAt >= requestedAt) return 'failed'
  return readAt && readAt >= requestedAt ? 'ready' : 'reading'
}

export async function listNetworks() {
  const networks = await TransitNetwork.query()
    .preload('stations', (query) => query.where({ isChosen: true }).orderBy('name'))
    .orderBy('name')
  return networks.map((network) => ({
    id: network.id,
    name: network.name,
    hasLiveTimes: network.updatesUrl !== null,
    state: stateOf(network),
    validUntil: network.validUntil,
    readAt: network.readAt?.toUTC().toISO() ?? null,
    stations: network.stations.map(({ id, name }) => ({ id, name })),
  }))
}

const escape = (text: string) => text.replaceAll(/[\\%_]/g, '\\$&')

export async function searchStations(networkId: string, search: string) {
  if (!(await TransitNetwork.find(networkId))) throw new NetworkNotFound()
  const query = TransitStation.query().where({ networkId })
  for (const word of search.split(/\s+/)) {
    query.whereRaw('unaccent(name) ilike unaccent(?)', [`%${escape(word)}%`])
  }
  const stations = await query.orderBy('name').limit(MOST_FOUND)
  return stations.map(({ id, name, latitude, longitude }) => ({ id, name, latitude, longitude }))
}

/**
 * Changes of the networks that the school follows. The settings of the school are locked first, so
 * that two people together never go over the limits.
 */
export default class TransitSettings {
  constructor(
    private readonly author: Author,
    private readonly trx: TransactionClientContract
  ) {}

  async add(entry: CatalogueEntry) {
    await lockSchoolSettings(this.trx)
    const known = await TransitNetwork.query({ client: this.trx })
    if (known.some(({ resourceId }) => resourceId === entry.resourceId)) throw new NetworkKnown()
    if (known.length >= MOST_NETWORKS) throw new TooManyNetworks()
    const { resourceId, name, detail, timetableUrl, updatesUrl, alertsUrl } = entry
    const network = await TransitNetwork.create(
      {
        ...{ resourceId, timetableUrl, updatesUrl, alertsUrl },
        name: [name, detail].filter(Boolean).join(', ').slice(0, 255),
        requestedAt: DateTime.now(),
      },
      { client: this.trx }
    )
    await this.readAgain(network)
    await this.log(`transit.network added ${resourceId}`)
    return network.id
  }

  async remove(id: string) {
    const network = await this.find(id)
    await network.delete()
    await this.log(`transit.network removed ${network.resourceId}`)
  }

  async choose(id: string, stationIds: string[]) {
    const network = await this.find(id)
    const own = () => TransitStation.query({ client: this.trx }).where({ networkId: id })
    const found = await own().whereIn('id', stationIds)
    if (found.length < stationIds.length) throw new StationNotFound()
    const elsewhere = await TransitStation.query({ client: this.trx })
      .where({ isChosen: true })
      .whereNot({ networkId: id })
    if (elsewhere.length + found.length > MOST_STATIONS) throw new TooManyStations()
    await own().whereNotIn('id', stationIds).where({ isChosen: true }).update({ isChosen: false })
    await own().whereIn('id', stationIds).update({ isChosen: true })
    await network.merge({ requestedAt: DateTime.now() }).save()
    await this.readAgain(network)
    await this.log(`transit.stations ${network.resourceId} ${stationIds.length}`)
  }

  private async find(id: string) {
    await lockSchoolSettings(this.trx)
    const network = await TransitNetwork.query({ client: this.trx })
      .where({ id })
      .forUpdate()
      .first()
    if (!network) throw new NetworkNotFound()
    return network
  }

  private async readAgain({ id }: TransitNetwork) {
    await ReadTimetableJob.dispatch({ networkId: id }).with(inTransaction(this.trx))
  }

  private async log(detail: string) {
    await new SecurityLog().record(
      { kind: 'setting_changed', personId: null, detail, ...this.author },
      this.trx
    )
  }
}
