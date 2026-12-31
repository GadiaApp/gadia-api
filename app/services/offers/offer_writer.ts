import { DateTime } from 'luxon'
import { ReferenceNotFound } from '#exceptions/structure_exceptions'
import { OffersOff } from '#exceptions/offer_exceptions'
import SubstitutionOffer from '#models/substitution_offer'
import LessonWriter, { type Choice, idsOf, TEACHERS } from '#services/day_changes/lesson_writer'
import { areOffersOn } from '#services/offers/standing_offers'

/**
 * Offers a lesson to some teachers. Each of them is checked now, and again when one takes it: the
 * lesson itself does not change before.
 */
export default class OfferWriter extends LessonWriter {
  async offer(choice: Choice, absentId: string | null, teacherIds: string[]) {
    if (!(await areOffersOn(this.trx))) throw new OffersOff()
    const { lesson, grants } = await this.open(choice)
    this.refuseCancelled(lesson)
    const current = idsOf(lesson.teachers)
    const isKnown = absentId === null ? current.length === 0 : current.includes(absentId)
    if (!isKnown || teacherIds.some((id) => current.includes(id))) throw new ReferenceNotFound()
    for (const id of teacherIds) {
      await this.checkSubstitute(id, lesson.heldOn, grants, lesson.subject)
    }
    await this.checkFree(lesson, { teacherIds }, TEACHERS)

    await this.close(lesson.id)
    const { heldOn, startMinute, endMinute } = lesson
    const offer = await SubstitutionOffer.create(
      {
        occurrenceId: lesson.id,
        absentId,
        ...{ heldOn, startMinute, endMinute },
        isUrgent: choice.isUrgent,
        offeredBy: this.rights.personId,
        takenBy: null,
        takenAt: null,
        createdAt: DateTime.now(),
      },
      { client: this.trx }
    )
    await offer.related('teachers').attach(teacherIds, this.trx)
  }

  async withdraw(choice: Choice) {
    await this.open(choice)
    await this.close(choice.id)
  }

  private close(occurrenceId: string) {
    return SubstitutionOffer.query({ client: this.trx })
      .where({ occurrenceId })
      .whereNull('takenAt')
      .delete()
  }
}
