import logger from '@adonisjs/core/services/logger'
import { readPublicFile } from '#services/public_fetch'
import {
  type LiveTrip,
  readAlerts,
  readUpdates,
  type TransitAlert,
} from '#services/transit/live_feed'

const LIMITS = { timeoutMs: 10_000, mostBytes: 10 * 1024 * 1024 }
const FRESH_MS = 60_000

/**
 * Older than this, a delay misleads: the display goes back to the timetable
 */
const LONGEST_MS = 3 * 60_000

interface Followed {
  id: string
  updatesUrl: string | null
  alertsUrl: string | null
}

interface Live {
  trips: LiveTrip[] | null
  alerts: TransitAlert[]
}

interface Kept<Value> {
  value: Value
  at: number
}

/**
 * A feed that is read again at most once a minute, and only while a display asks for it. Nobody
 * waits for the network: each one gets what is known, and the next one gets better.
 */
class Feed<Value> {
  private kept: Kept<Value> | null = null
  private askedAt = 0
  private isAsking = false

  /**
   * "read" gives the value and the moment when the network wrote it
   */
  latest(read: () => Promise<Kept<Value>>): Value | null {
    if (!this.isAsking && Date.now() - this.askedAt >= FRESH_MS) void this.ask(read)
    return this.kept && Date.now() - this.kept.at < LONGEST_MS ? this.kept.value : null
  }

  private async ask(read: () => Promise<Kept<Value>>) {
    this.isAsking = true
    this.askedAt = Date.now()
    try {
      this.kept = await read()
    } catch (error) {
      logger.warn({ err: error }, 'A live feed of a transit network cannot be read')
    } finally {
      this.isAsking = false
    }
  }
}

const updates = new Map<string, Feed<LiveTrip[]>>()
const alerts = new Map<string, Feed<TransitAlert[]>>()

function feedOf<Value>(feeds: Map<string, Feed<Value>>, url: string) {
  const known = feeds.get(url)
  if (known) return known
  const feed = new Feed<Value>()
  feeds.set(url, feed)
  return feed
}

export function readLive({ updatesUrl, alertsUrl }: Followed): Live {
  const trips =
    updatesUrl &&
    feedOf(updates, updatesUrl).latest(async () => {
      const { at, trips: value } = readUpdates(await readPublicFile(updatesUrl, LIMITS))
      return { value, at: at ? at * 1000 : Date.now() }
    })
  const found =
    alertsUrl &&
    feedOf(alerts, alertsUrl).latest(async () => ({
      value: readAlerts(await readPublicFile(alertsUrl, LIMITS)),
      at: Date.now(),
    }))
  return { trips: trips || null, alerts: found || [] }
}
