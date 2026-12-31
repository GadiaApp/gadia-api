import LatestValue from '#services/latest_value'
import { readPublicFile } from '#services/public_fetch'
import {
  type LiveTrip,
  readAlerts,
  readUpdates,
  type TransitAlert,
} from '#services/transit/live_feed'

const LIMITS = { timeoutMs: 10_000, mostBytes: 10 * 1024 * 1024 }

/**
 * An old delay misleads: the display goes back to the timetable
 */
const FRESHNESS = { freshMs: 60_000, longestMs: 3 * 60_000 }

interface Followed {
  id: string
  updatesUrl: string | null
  alertsUrl: string | null
}

interface Live {
  trips: LiveTrip[] | null
  alerts: TransitAlert[]
}

const updates = new Map<string, LatestValue<LiveTrip[]>>()
const alerts = new Map<string, LatestValue<TransitAlert[]>>()

function feedOf<Value>(feeds: Map<string, LatestValue<Value>>, url: string) {
  const feed = feeds.get(url) ?? new LatestValue<Value>('A live feed of a network', FRESHNESS)
  feeds.set(url, feed)
  return feed
}

export function readLive({ updatesUrl, alertsUrl }: Followed): Live {
  const trips =
    updatesUrl &&
    feedOf(updates, updatesUrl).get(async () => {
      const { at, trips: value } = readUpdates(await readPublicFile(updatesUrl, LIMITS))
      return { value, at: at ? Math.min(at * 1000, Date.now()) : Date.now() }
    })
  const found =
    alertsUrl &&
    feedOf(alerts, alertsUrl).get(async () => ({
      value: readAlerts(await readPublicFile(alertsUrl, LIMITS)),
      at: Date.now(),
    }))
  return { trips: trips ? trips.value : null, alerts: found ? found.value : [] }
}
