import type { Grant } from '#contracts/rights'
import Enrolment from '#models/enrolment'
import Guardianship from '#models/guardianship'
import Person from '#models/person'
import { activeOn } from '#services/calendar'
import { findDeparture } from '#services/departure'
import FamilyService from '#services/family_service'
import { byLabel, byName, describeName } from '#services/names'
import type { Rights } from '#services/rights_service'

const isSchool = ({ scope }: Grant) => scope.kind === 'school'

function contactOf({ contactEmail, phone, postalAddress }: Person) {
  return { contactEmail, phone, postalAddress }
}

/**
 * Reads what a person can see about a pupil, and nothing more.
 */
export default class PupilFile {
  constructor(
    private rights: Rights,
    private family = new FamilyService()
  ) {}

  /**
   * Returns no file for a pupil out of reach, as for one who does not exist. The
   * grants are the rights that allowed each part, for the log.
   */
  async read(pupilId: string) {
    const identity = await this.rights.explain('pupil.identity', pupilId)
    if (!identity) return { file: null, grants: [] }

    const record = await this.rights.explain('pupil.record', pupilId)
    const guardians = await this.rights.explain('pupil.guardians', pupilId)
    const enrol = await this.rights.explain('pupil.enrol', pupilId)
    const pupil = await Person.findOrFail(pupilId)
    const file = {
      ...describeName(pupil),
      groups: await this.listGroups(pupilId),
      departure: enrol && isSchool(enrol) ? await this.lastDayOf(pupilId) : null,
      record: record && (await this.readRecord(pupil, record)),
      guardians: guardians && (await this.listGuardians(pupilId, guardians)),
    }
    return { file, grants: [identity, record, guardians, enrol].filter((grant) => grant !== null) }
  }

  /**
   * For those who choose the classes: the last day of a pupil who leaves the
   * school, or has left it
   */
  private async lastDayOf(pupilId: string) {
    const departure = await findDeparture(pupilId)
    return departure && departure.lastDay
  }

  private async listGroups(pupilId: string) {
    const { day } = this.rights
    const links = await activeOn(Enrolment.query().where({ pupilId }), day)
      .whereHas('group', (group) =>
        group.whereHas('schoolYear', (year) =>
          year.where('startsOn', '<=', day).where('endsOn', '>=', day)
        )
      )
      .preload('group')
    return links.map(({ group: { id, kind, name } }) => ({ id, kind, name })).sort(byLabel)
  }

  /**
   * A pupil often lives at the address of a guardian who hides it: families
   * then see no address. A family can share the session of the pupil, so the
   * pupil does not see it either.
   */
  private async readRecord(pupil: Person, grant: Grant) {
    const { birthDate, isContactConfidential } = pupil
    const contact = contactOf(pupil)
    const isForSchool = isSchool(grant)
    const official = {
      nationalNumber: isForSchool ? pupil.nationalNumber : null,
      birthPlace: isForSchool ? pupil.birthPlace : null,
    }
    const relatives = await this.family.relativesOf(this.rights.personId)
    if (isSchool(grant) && !relatives.has(pupil.id)) {
      return { birthDate, ...official, ...contact, isContactHidden: false }
    }

    const isHidden = isContactConfidential || (await this.hasHiddenGuardian(pupil.id))
    if (!isHidden) return { birthDate, ...official, ...contact, isContactHidden: false }
    return {
      birthDate,
      ...official,
      contactEmail: null,
      phone: null,
      postalAddress: null,
      isContactHidden: true,
    }
  }

  /**
   * Counts the former and future links too: the pupil can already live with
   * this guardian, or still do.
   */
  private async hasHiddenGuardian(pupilId: string) {
    const link = await Guardianship.query()
      .where({ pupilId })
      .whereNot('guardianId', this.rights.personId)
      .whereHas('guardian', (guardian) => guardian.where('isContactConfidential', true))
      .first()
    return link !== null
  }

  /**
   * Only the school life and the management see a hidden address, and who lost
   * their access or will. The teachers, when the school allows it, only see whom to
   * reach. Someone who works at the school never sees how to reach their
   * own family: a colleague answers in their place.
   */
  private async listGuardians(pupilId: string, grant: Grant) {
    const { day } = this.rights
    const links = await this.guardiansOf(pupilId).preload('guardian')
    const later = isSchool(grant) ? await this.plannedFor(pupilId) : []
    const known = new Set(links.map(({ guardianId }) => guardianId))
    const relatives = await this.family.relativesOf(this.rights.personId)
    return [...links, ...later.filter(({ guardianId }) => !known.has(guardianId))]
      .filter(({ access }) => isSchool(grant) || access !== 'none')
      .map(({ guardian, access, startsOn }) => {
        const planned = later.find(({ guardianId }) => guardianId === guardian.id)
        const isContactHidden =
          relatives.has(guardian.id) || (guardian.isContactConfidential && !isSchool(grant))
        const contact = contactOf(guardian)
        return {
          ...describeName(guardian),
          access: isSchool(grant) && startsOn <= day ? access : null,
          next: planned ? { access: planned.access, from: planned.startsOn } : null,
          contactEmail: isContactHidden ? null : contact.contactEmail,
          phone: isContactHidden ? null : contact.phone,
          postalAddress: isContactHidden ? null : contact.postalAddress,
          isContactHidden,
        }
      })
      .sort(byName)
  }

  /**
   * Finds the next change of each guardian, those to come included
   */
  private async plannedFor(pupilId: string) {
    const links = await Guardianship.query()
      .where({ pupilId })
      .where('startsOn', '>', this.rights.day)
      .preload('guardian')
      .orderBy('startsOn')
    const first = new Map<string, Guardianship>()
    for (const link of links) {
      if (!first.has(link.guardianId)) first.set(link.guardianId, link)
    }
    return [...first.values()]
  }

  private guardiansOf(pupilId: string) {
    return activeOn(Guardianship.query().where({ pupilId }), this.rights.day)
  }
}
