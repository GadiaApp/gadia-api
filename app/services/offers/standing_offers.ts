import db from '@adonisjs/lucid/services/db'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type Occurrence from '#models/occurrence'
import SchoolSettings from '#models/school_settings'
import SubstitutionOffer from '#models/substitution_offer'
import { schoolTime } from '#services/calendar'
import { hasBegun } from '#services/occurrences/plan'

export async function areOffersOn(client: QueryClientContract = db.connection()) {
  const settings = await SchoolSettings.query({ client }).first()
  return settings?.offersSubstitutions ?? false
}

/**
 * Tells whether the lesson is still the one that was offered. Its room does not count: another one
 * changes nothing for whoever takes it.
 */
export function stands(offer: SubstitutionOffer, lesson: Occurrence): boolean {
  const isSameTime =
    lesson.heldOn === offer.heldOn &&
    lesson.startMinute === offer.startMinute &&
    lesson.endMinute === offer.endMinute
  const present = lesson.teachers.map(({ id }) => id)
  const isSameTeacher =
    offer.absentId === null ? present.length === 0 : present.includes(offer.absentId)
  return isSameTime && isSameTeacher && !lesson.isCancelled && !hasBegun(lesson, schoolTime())
}

/**
 * Lists the offers between two days that somebody can still take. None when the school has turned
 * them off.
 */
export async function listStanding(
  { from, to }: { from: string; to: string },
  client: QueryClientContract = db.connection()
): Promise<SubstitutionOffer[]> {
  if (!(await areOffersOn(client))) return []
  const offers = await SubstitutionOffer.query({ client })
    .whereNull('takenAt')
    .whereBetween('heldOn', [from, to])
    .preload('teachers')
    .preload('occurrence', (lesson) => lesson.preload('teachers').preload('groups'))
    .orderBy('heldOn')
    .orderBy('startMinute')
  return offers.filter((offer) => stands(offer, offer.occurrence))
}
