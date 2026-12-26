import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Target } from '#contracts/logs'
import type { Grant } from '#contracts/rights'
import { PersonOutOfReach } from '#exceptions/management_exceptions'
import { InvalidLinkDates, OverlappingLink } from '#exceptions/people_exceptions'
import { ChangedMeanwhile, LastEnrolment, OutOfYear } from '#exceptions/structure_exceptions'
import { GroupNotFound } from '#exceptions/rights_exceptions'
import Enrolment from '#models/enrolment'
import type Group from '#models/group'
import type { GroupKind } from '#models/group'
import Person from '#models/person'
import SchoolYear from '#models/school_year'
import { activeOn, dayBefore, dayWithin } from '#services/calendar'
import { endSchooling, findDeparture, resumeSchooling } from '#services/departure'
import EnrolmentService from '#services/enrolment_service'
import { openGroup } from '#services/group_manager'
import { isLent, refuseLastingGain } from '#services/lasting_gain'
import PersonScope from '#services/person_scope'
import type { Rights } from '#services/rights_service'
import { lockOpenYear } from '#services/school_calendar'

type Log = (target: Target, grants: Grant[]) => Promise<void>

interface Opened {
  group: Group
  year: SchoolYear
  grant: Grant
}

/**
 * Puts pupils in classes and groups, within the rights of a person. A change
 * applies to all the pupils, or to none. "log" writes the line
 * of each pupil, and of the class or group they join or leave.
 */
export default class EnrolmentManager {
  private service = new EnrolmentService()

  constructor(
    private rights: Rights,
    private trx: TransactionClientContract,
    private log: Log
  ) {}

  async enrol(groupId: string, pupilIds: string[], from?: string) {
    const opened = await this.open(groupId)
    const day = from ?? dayWithin(opened.year, this.rights.day)
    await this.forEach(pupilIds, opened, true, (pupilId) =>
      this.service.enrol({ pupilId, groupId, from: day }, this.trx)
    )
  }

  async changeClass(formerId: string, groupId: string, pupilIds: string[], on?: string) {
    const { year } = await this.open(formerId, 'class')
    const target = await this.open(groupId, 'class')
    if (formerId === groupId) throw new OverlappingLink()
    if (target.year.id !== year.id) throw new InvalidLinkDates()
    const from = on ?? dayWithin(year, this.rights.day)
    await this.forEach(pupilIds, target, true, (pupilId) =>
      this.service.changeClass({ pupilId, groupId, from, formerId }, this.trx)
    )
  }

  /**
   * "on" is the last day. Without it, the pupils leave at once.
   */
  async remove(groupId: string, pupilIds: string[], on?: string) {
    const opened = await this.open(groupId)
    const day = dayWithin(opened.year, this.rights.day)
    await this.forEach(pupilIds, opened, false, async (pupilId) => {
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

  /**
   * Ends every class and group of pupils who leave the school.
   */
  async depart(pupilIds: string[], lastDay: string) {
    const { trx: client } = this
    const year = await SchoolYear.query({ client })
      .where('startsOn', '<=', lastDay)
      .where('endsOn', '>=', lastDay)
      .first()
    if (!year) throw new OutOfYear()
    await lockOpenYear(year.id, client)
    await this.forPupils(pupilIds, (pupilId) => endSchooling(pupilId, lastDay, client))
  }

  /**
   * For a departure that was a mistake. It gives pupils back to their teachers,
   * as an enrolment does.
   */
  async cancelDeparture(pupilIds: string[]) {
    const { trx: client } = this
    await this.forPupils(pupilIds, async (pupilId, grant) => {
      const departure = await findDeparture(pupilId, client)
      if (!departure) throw new ChangedMeanwhile()
      await lockOpenYear(departure.year.id, client)
      if (isLent(grant)) {
        for (const { group } of departure.links) await refuseLastingGain(this.rights, group, client)
      }
      await resumeSchooling(departure, client)
    })
  }

  /**
   * Nobody changes the classes of their own family, as for their records.
   */
  private async forPupils(
    pupilIds: string[],
    change: (pupilId: string, grant: Grant) => Promise<unknown>
  ) {
    const scope = new PersonScope(this.rights, this.trx)
    await Person.query({ client: this.trx }).whereIn('id', pupilIds).orderBy('id').forUpdate()
    for (const pupilId of pupilIds) {
      const grant = await this.rights.explain('pupil.enrol', pupilId, this.trx)
      if (!grant) throw new PersonOutOfReach(pupilId)
      await scope.refuseFamily(pupilId)
      await change(pupilId, grant)
      await this.log({ kind: 'pupil', id: pupilId }, [grant])
    }
  }

  private async erase(link: Enrolment) {
    const other = await Enrolment.query({ client: this.trx })
      .where({ pupilId: link.pupilId })
      .whereNot('id', link.id)
      .first()
    if (!other) throw new LastEnrolment()
    await link.delete()
  }

  private async open(groupId: string, kind?: GroupKind): Promise<Opened> {
    const grant = await this.rights.explainGroup('pupil.enrol', groupId, true, this.trx)
    if (!grant) throw new GroupNotFound(groupId)
    return { grant, ...(await openGroup(groupId, this.trx, kind)) }
  }

  /**
   * Nobody changes the class of their own family, as for their records.
   */
  private async forEach(
    pupilIds: string[],
    { group, grant: groupGrant }: Opened,
    isJoining: boolean,
    change: (pupilId: string) => Promise<unknown>
  ) {
    const scope = new PersonScope(this.rights, this.trx)
    await Person.query({ client: this.trx }).whereIn('id', pupilIds).orderBy('id').forUpdate()
    for (const pupilId of pupilIds) {
      const grant = await this.rights.explain('pupil.enrol', pupilId, this.trx)
      if (!grant) throw new PersonOutOfReach(pupilId)
      const grants = [grant, groupGrant]
      if (isJoining && grants.some(isLent)) await refuseLastingGain(this.rights, group, this.trx)
      await scope.refuseFamily(pupilId)
      await change(pupilId)
      await this.log({ kind: 'pupil', id: pupilId }, grants)
    }
    await this.log({ kind: 'group', id: group.id }, [groupGrant])
  }
}
