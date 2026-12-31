import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import { schoolTime } from '#services/calendar'
import { grantsOver } from '#services/day_changes/reach'
import { byName, describeName } from '#services/names'
import { areOffersOn, listStanding } from '#services/offers/standing_offers'
import type { Rights } from '#services/rights_service'

/**
 * Time before the lesson when somebody has to decide without waiting any longer
 */
const LAST_CALL = 60

/**
 * Lists the offers of a day that nobody has taken yet, with who was asked and who cannot come
 */
export async function readDayOffers(day: string, rights: Rights, client: QueryClientContract) {
  const isOn = await areOffersOn(client)
  const now = schoolTime()
  const offers = await listStanding({ from: day, to: day }, client)
  return {
    isOn,
    offers: offers
      .filter(({ occurrence }) => grantsOver(rights, occurrence.groups).length > 0)
      .map(({ id, occurrenceId, startMinute, teachers }) => ({
        id,
        lessonId: occurrenceId,
        isLate: day === now.day && startMinute - now.minute <= LAST_CALL,
        teachers: teachers
          .map((person) => ({
            ...describeName(person),
            hasDeclined: person.$extras.pivot_declined_at !== null,
          }))
          .sort(byName),
      })),
  }
}
