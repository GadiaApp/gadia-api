import { DateTime } from 'luxon'
import type { LiveStop, LiveTrip } from '#services/transit/live_feed'
import type { Departure, LineSign } from '#services/transit/timetable_reader'

/**
 * A departure of the timetable, on one day of service
 */
export interface PlannedDeparture extends Omit<Departure, 'stationId' | 'serviceId'> {
  day: string
}

export interface NextDeparture extends LineSign {
  destination: string
  routeId: string
  stopId: string
  at: DateTime

  /**
   * The network says where the bus is. Otherwise the hour is the one of the timetable.
   */
  isLive: boolean
}

interface Moment {
  now: DateTime
  zone: string

  /**
   * Null when the network has no live feed, or when it does not answer
   */
  trips: LiveTrip[] | null
}

const HALF_A_DAY = 12 * 3600

/**
 * The hours of a timetable count from twelve hours before noon: on the day when the clocks change,
 * it is not midnight.
 */
const timeOf = ({ day, seconds }: PlannedDeparture, zone: string) =>
  DateTime.fromISO(`${day}T12:00`, { zone }).plus({ seconds: seconds - HALF_A_DAY })

/**
 * What the live feed says of this stop. A bus that is late at a stop stays so at the next ones,
 * until the feed says something else.
 */
function findStop(trip: LiveTrip, { sequence, stopId }: PlannedDeparture): LiveStop | null {
  const own = trip.stops.find((stop) =>
    stop.sequence === null ? stop.stopId === stopId : stop.sequence === sequence
  )
  if (own) return own
  const before = trip.stops.filter((stop) => stop.sequence !== null && stop.sequence < sequence)
  const nearest = before.toSorted((one, other) => other.sequence! - one.sequence!).at(0)
  return nearest ? { ...nearest, time: null, isSkipped: false } : null
}

/**
 * Lists what leaves from now on, the first one first
 */
export function listNextDepartures(
  departures: PlannedDeparture[],
  { now, zone, trips }: Moment
): NextDeparture[] {
  const tripsOf = Map.groupBy(trips ?? [], ({ tripId }) => tripId)
  const next = departures.flatMap((departure): NextDeparture[] => {
    const { line, mode, color, textColor, destination, routeId, stopId, tripId, day } = departure
    const planned = timeOf(departure, zone)
    const same = tripId === null ? [] : (tripsOf.get(tripId) ?? [])
    const trip = same.find((one) => one.day === null || one.day === day)
    const stop = trip && findStop(trip, departure)
    if (trip?.isCancelled || stop?.isSkipped) return []

    const isLive = Boolean(stop && (stop.time !== null || stop.delay !== null))
    const live = stop?.time
      ? DateTime.fromSeconds(stop.time, { zone })
      : planned.plus({ seconds: stop?.delay ?? 0 })
    const sign = { line, mode, color, textColor }
    return [{ ...sign, destination, routeId, stopId, at: live, isLive }]
  })
  return next
    .filter((one) => one.at >= now.startOf('minute'))
    .toSorted((one, other) => one.at.toMillis() - other.at.toMillis())
}
