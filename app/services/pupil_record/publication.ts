import { DateTime } from 'luxon'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import env from '#start/env'
import type { Publication } from '#contracts/pupil_record'
import SchoolSettings from '#models/school_settings'
import { nextMorning } from '#services/disconnection'

const USUAL_MINUTE = 18 * 60
const FRIDAY = 5

/**
 * The minute of the day when the families read what is new, or null for at once
 */
export async function readPublicationMinute(client: QueryClientContract): Promise<number | null> {
  const row = await SchoolSettings.first({ client })
  return row ? row.publicationMinute : USUAL_MINUTE
}

/**
 * When a family reads something written now. The author has until the hour of the school to correct
 * it; later than this hour, it waits for the next working morning.
 */
export function usualMoment(
  minute: number | null,
  zone = env.get('TZ'),
  now: DateTime = DateTime.now()
): DateTime {
  const local = now.setZone(zone)
  const isBefore = minute !== null && local.hour * 60 + local.minute < minute
  if (isBefore && local.weekday <= FRIDAY) {
    return local.startOf('day').set({ hour: Math.floor(minute / 60), minute: minute % 60 })
  }
  return nextMorning(zone, now) ?? now
}

/**
 * Null keeps it from the family until somebody decides
 */
export async function momentOf(choice: Publication, client: QueryClientContract) {
  if (choice === 'held') return null
  if (choice === 'now') return DateTime.now()
  return usualMoment(await readPublicationMinute(client))
}

export const isShown = ({ shownFrom }: { shownFrom: DateTime | null }) =>
  shownFrom !== null && shownFrom <= DateTime.now()
