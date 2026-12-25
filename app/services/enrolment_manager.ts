import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Grant } from '#contracts/rights'
import { PersonOutOfReach } from '#exceptions/management_exceptions'
import { InvalidLinkDates, OverlappingLink } from '#exceptions/people_exceptions'
import { ChangedMeanwhile, LastEnrolment } from '#exceptions/structure_exceptions'
import { GroupNotFound } from '#exceptions/rights_exceptions'
import Enrolment from '#models/enrolment'
import type { GroupKind } from '#models/group'
import Person from '#models/person'
import { activeOn, dayBefore, dayWithin } from '#services/calendar'
import EnrolmentService from '#services/enrolment_service'
import { openGroup } from '#services/group_manager'
import PersonScope from '#services/person_scope'
import type { Rights } from '#services/rights_service'

type Log = (pupilId: string, grants: Grant[]) => Promise<void>

/**
 * Puts pupils in classes and groups, within the rights of a person. A change
 * applies to all the pupils, or to none. "log" writes the line of each one.
 */
export default class EnrolmentManager {
  private service = new EnrolmentService()

  constructor(
    private rights: Rights,
    private trx: TransactionClientContract,
    private log: Log
  ) {}

  async enrol(groupId: string, pupilIds: string[], from?: string) {
    const { year } = await this.open(groupId)
    const day = from ?? dayWithin(year, this.rights.day)
    await this.forEach(pupilIds, (pupilId) =>
      this.service.enrol({ pupilId, groupId, from: day }, this.trx)
    )
  }

  async changeClass(formerId: string, groupId: string, pupilIds: string[], on?: string) {
    const { year } = await this.open(formerId, 'class')
    const target = await this.open(groupId, 'class')
    if (formerId === groupId) throw new OverlappingLink()
    if (target.year.id !== year.id) throw new InvalidLinkDates()
    const from = on ?? dayWithin(year, this.rights.day)
    await this.forEach(pupilIds, (pupilId) =>
      this.service.changeClass({ pupilId, groupId, from, formerId }, this.trx)
    )
  }

  /**
   * "on" is the last day. Without it, the pupils leave at once.
   */
  async remove(groupId: string, pupilIds: string[], on?: string) {
    const { year } = await this.open(groupId)
    const day = dayWithin(year, this.rights.day)
    await this.forEach(pupilIds, async (pupilId) => {
      const links = Enrolment.query({ client: this.trx }).where({ pupilId, groupId })
      if (on) {
        const link = await activeOn(links, on).first()
        if (!link) throw new ChangedMeanwhile()
        await link.merge({ endsOn: on }).save()
        return
      }
      const link = await links
        .where((open) => open.whereNull('endsOn').orWhere('endsOn', '>=', day))
        .orderBy('startsOn')
        .first()
      if (!link) throw new ChangedMeanwhile()
      if (link.startsOn < day) await link.merge({ endsOn: dayBefore(day) }).save()
      else await this.erase(link)
    })
  }

  private async erase(link: Enrolment) {
    const other = await Enrolment.query({ client: this.trx })
      .where({ pupilId: link.pupilId })
      .whereNot('id', link.id)
      .first()
    if (!other) throw new LastEnrolment()
    await link.delete()
  }

  private async open(groupId: string, kind?: GroupKind) {
    const grant = await this.rights.explainGroup('pupil.enrol', groupId, true)
    if (!grant) throw new GroupNotFound()
    return openGroup(groupId, this.trx, kind)
  }

  /**
   * Nobody changes the class of their own family, as for their records.
   */
  private async forEach(pupilIds: string[], change: (pupilId: string) => Promise<unknown>) {
    const scope = new PersonScope(this.rights, this.trx)
    await Person.query({ client: this.trx }).whereIn('id', pupilIds).orderBy('id').forUpdate()
    for (const pupilId of pupilIds) {
      const grant = await this.rights.explain('pupil.enrol', pupilId)
      if (!grant) throw new PersonOutOfReach(pupilId)
      await scope.refuseFamily(pupilId)
      await change(pupilId)
      await this.log(pupilId, [grant])
    }
  }
}
