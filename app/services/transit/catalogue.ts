import vine from '@vinejs/vine'
import logger from '@adonisjs/core/services/logger'
import { CatalogueUnavailable } from '#exceptions/transit_exceptions'
import { readPublicFile } from '#services/public_fetch'

const ADDRESS = 'https://transport.data.gouv.fr/api/datasets'
const LIMITS = { timeoutMs: 20_000, mostBytes: 20 * 1024 * 1024 }
const KEPT_MS = 60 * 60 * 1000
const MOST_FOUND = 20

/**
 * A network of the national catalogue, with one file of timetables. Some publish several.
 */
export interface CatalogueEntry {
  resourceId: string
  name: string

  /**
   * Name of the file, when the network has several
   */
  detail: string | null
  timetableUrl: string
  updatesUrl: string | null
  alertsUrl: string | null
}

const datasetsValidator = vine.create(
  vine.object({
    datasets: vine.array(
      vine.object({
        type: vine.string().optional(),
        title: vine.string(),
        resources: vine.array(
          vine.object({
            id: vine.number(),
            title: vine.string().optional(),
            format: vine.string().optional(),
            url: vine.string().optional(),
            is_available: vine.boolean().optional(),
            features: vine.array(vine.string()).optional(),
          })
        ),
      })
    ),
  })
)

type Dataset = Awaited<ReturnType<typeof datasetsValidator.validate>>['datasets'][number]

/**
 * Lists what can be read of a dataset. With several live feeds, nobody can tell which one goes with
 * which file: the timetable is used alone.
 */
function listEntries({ title, resources }: Dataset): CatalogueEntry[] {
  const usable = resources.filter((one) => one.is_available !== false && one.url)
  const files = usable.filter(({ format }) => format?.toUpperCase() === 'GTFS')
  const liveUrl = (feature: string) => {
    const feeds = usable.filter(
      ({ format, features }) =>
        format?.toLowerCase() === 'gtfs-rt' && features?.some((one) => one === feature)
    )
    return feeds.length === 1 ? feeds[0].url! : null
  }
  return files.map((file) => ({
    resourceId: String(file.id),
    name: title,
    detail: files.length > 1 ? (file.title ?? null) : null,
    timetableUrl: file.url!,
    updatesUrl: liveUrl('trip_updates'),
    alertsUrl: liveUrl('service_alerts'),
  }))
}

export async function parseCatalogue(content: Buffer): Promise<CatalogueEntry[]> {
  const { datasets } = await datasetsValidator.validate({
    datasets: JSON.parse(content.toString('utf8')),
  })
  return datasets.filter(({ type }) => type === 'public-transit').flatMap(listEntries)
}

const plain = (text: string) =>
  text
    .normalize('NFD')
    .replaceAll(/\p{Diacritic}/gu, '')
    .toLowerCase()

/**
 * Finds the networks whose name has all these words
 */
export function searchEntries(entries: CatalogueEntry[], search: string) {
  const words = plain(search).split(/\s+/)
  return entries
    .filter(({ name, detail }) => {
      const text = plain(`${name} ${detail ?? ''}`)
      return words.every((word) => text.includes(word))
    })
    .toSorted((one, other) => one.name.localeCompare(other.name, 'fr'))
    .slice(0, MOST_FOUND)
}

/**
 * National catalogue of the transit networks. It changes little: one reading serves for an hour.
 */
class Catalogue {
  private known: { entries: Promise<CatalogueEntry[]>; until: number } | null = null

  async search(text: string) {
    return searchEntries(await this.read(), text)
  }

  async find(resourceId: string) {
    const entries = await this.read()
    return entries.find((one) => one.resourceId === resourceId) ?? null
  }

  download(): Promise<Buffer> {
    return readPublicFile(ADDRESS, LIMITS)
  }

  private async read() {
    if (!this.known || this.known.until < Date.now()) {
      const entries = this.download().then(parseCatalogue)
      this.known = { entries, until: Date.now() + KEPT_MS }
    }
    try {
      return await this.known.entries
    } catch (error) {
      this.known = null
      logger.warn({ err: error }, 'The catalogue of the transit networks cannot be read')
      throw new CatalogueUnavailable()
    }
  }
}

/**
 * Shared by the whole server, with what it has read
 */
export const catalogue = new Catalogue()
