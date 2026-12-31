import { DateTime } from 'luxon'
import db from '@adonisjs/lucid/services/db'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Author } from '#contracts/logs'
import { ANY_ENTRY } from '#contracts/sign_in'
import { LessonNotFound } from '#exceptions/day_exceptions'
import { OfferGone, OfferNotFound, OfferTaken } from '#exceptions/offer_exceptions'
import Account from '#models/account'
import Occurrence from '#models/occurrence'
import SubstitutionOffer from '#models/substitution_offer'
import { schoolTime, today } from '#services/calendar'
import LessonChanges from '#services/day_changes/lesson_changes'
import { areOffersOn, listStanding, stands } from '#services/offers/standing_offers'
import RightsService, { type Rights } from '#services/rights_service'
import { describeLesson, withDetails } from '#services/schedules'
import { lockOpenYear } from '#services/school_calendar'

/**
 * Further than any lesson that somebody offers
 */
const LAST_DAY = '9999-12-31'

const wasAsked = (offer: SubstitutionOffer, personId: string) =>
  offer.teachers.some(({ id }) => id === personId)

const hasDeclined = (offer: SubstitutionOffer, personId: string) =>
  offer.teachers.some(({ id, $extras }) => id === personId && $extras.pivot_declined_at !== null)

/**
 * Lists what a teacher can take, without what they have refused. A lesson that a colleague took
 * stays until it begins: they were asked too.
 */
export async function listOwnOffers(personId: string) {
  if (!(await areOffersOn())) return []
  const { day } = schoolTime()
  const standing = await listStanding({ from: day, to: LAST_DAY })
  const taken = await SubstitutionOffer.query()
    .whereNotNull('takenAt')
    .where('heldOn', '>=', day)
    .preload('teachers')
    .preload('occurrence')
  const left = taken.filter(({ takenBy, heldOn, startMinute }) => {
    const { minute } = schoolTime()
    return takenBy !== personId && (heldOn > day || startMinute > minute)
  })
  const own = [...standing, ...left].filter(
    (offer) => wasAsked(offer, personId) && !hasDeclined(offer, personId)
  )
  const lessons = await withDetails(
    Occurrence.query().whereIn(
      'id',
      own.map(({ occurrenceId }) => occurrenceId)
    )
  )
  const lessonOf = new Map(lessons.map((lesson) => [lesson.id, describeLesson(lesson)]))
  return own
    .toSorted(
      (one, other) => one.heldOn.localeCompare(other.heldOn) || one.startMinute - other.startMinute
    )
    .map(({ id, occurrenceId, heldOn, takenAt }) => {
      const { startMinute, endMinute, subject, groups, rooms } = lessonOf.get(occurrenceId)!
      return {
        id,
        isTaken: takenAt !== null,
        lesson: {
          ...{ date: heldOn, startMinute, endMinute, subject: subject.name },
          groups: groups.map(({ name }) => name),
          rooms: rooms.map(({ name }) => name),
        },
      }
    })
}

/**
 * Locks an offer that was made to this person. Every change of a lesson locks the year first.
 */
async function open(id: string, personId: string, trx: TransactionClientContract) {
  const found = await SubstitutionOffer.query({ client: trx })
    .where({ id })
    .preload('occurrence')
    .first()
  if (!found) throw new OfferNotFound()
  await lockOpenYear(found.occurrence.schoolYearId, trx)
  const offer = await SubstitutionOffer.query({ client: trx }).where({ id }).forUpdate().first()
  if (!offer) throw new OfferGone()
  await offer.load('teachers')
  if (!wasAsked(offer, personId)) throw new OfferNotFound()
  if (offer.takenAt) throw new OfferTaken()
  if (!(await areOffersOn(trx))) throw new OfferGone()
  return offer
}

/**
 * The lesson is given with the rights that whoever offered it still has today: an offer never lasts
 * longer than them.
 */
async function rightsBehind({ offeredBy }: SubstitutionOffer, trx: TransactionClientContract) {
  const account = await Account.query({ client: trx }).where({ personId: offeredBy }).first()
  if (account?.status !== 'active') throw new OfferGone()
  return new RightsService().load(offeredBy, today(), ANY_ENTRY, trx)
}

export async function takeOffer(
  id: string,
  { personId }: Rights,
  author: Author,
  trx: TransactionClientContract
) {
  const offer = await open(id, personId, trx)
  const lesson = await Occurrence.findOrFail(offer.occurrenceId, { client: trx })
  await lesson.load('teachers')
  if (!stands(offer, lesson)) throw new OfferGone()

  const changes = new LessonChanges(await rightsBehind(offer, trx), author, trx)
  const choice = { id: lesson.id, version: lesson.version, isUrgent: offer.isUrgent }
  try {
    await changes.substitute(choice, personId, offer.absentId)
  } catch (error) {
    throw error instanceof LessonNotFound ? new OfferGone() : error
  }
  await offer.merge({ takenBy: personId, takenAt: DateTime.now() }).save()
  return lesson.id
}

export async function declineOffer(id: string, { personId }: Rights) {
  await db.transaction(async (trx) => {
    const offer = await open(id, personId, trx)
    await trx
      .from('substitution_offer_teachers')
      .where({ offer_id: offer.id, teacher_id: personId })
      .update({ declined_at: new Date() })
  })
}
