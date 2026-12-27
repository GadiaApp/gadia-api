import { DateTime } from 'luxon'
import env from '#start/env'

const MORNING = 7
const EVENING = 20
const FRIDAY = 5

/**
 * Tells when the families see something new. In the evening, at night and
 * during the weekend, it waits for the next working morning: everybody has the
 * right to disconnect. Null for at once.
 */
export function nextMorning(zone = env.get('TZ'), now: DateTime = DateTime.now()): DateTime | null {
  const local = now.setZone(zone)
  const isWeekend = local.weekday > FRIDAY
  if (!isWeekend && local.hour >= MORNING && local.hour < EVENING) return null
  let morning = local.startOf('day').set({ hour: MORNING })
  if (local.hour >= MORNING) morning = morning.plus({ days: 1 })
  while (morning.weekday > FRIDAY) morning = morning.plus({ days: 1 })
  return morning
}

/**
 * Same answer for a change that somebody can call urgent.
 */
export const whenShown = (isUrgent: boolean) => (isUrgent ? null : nextMorning())
