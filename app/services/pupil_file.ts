import type { Grant } from '#contracts/rights'
import Enrolment from '#models/enrolment'
import Guardianship from '#models/guardianship'
import Person from '#models/person'
import { activeOn } from '#services/calendar'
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
  constructor(private rights: Rights) {}

  /**
   * Returns no file for a pupil out of reach, as for one who does not exist. The
   * grants are the rights that allowed each part, for the log.
   */
  async read(pupilId: string) {
    const identity = await this.rights.explain('pupil.identity', pupilId)
    if (!identity) return { file: null, grants: [] }

    const record = await this.rights.explain('pupil.record', pupilId)
    const guardians = await this.rights.explain('pupil.guardians', pupilId)
    const pupil = await Person.findOrFail(pupilId)
    const file = {
      ...describeName(pupil),
      groups: await this.listGroups(pupilId),
      record: record && (await this.readRecord(pupil, record)),
      guardians: guardians && (await this.listGuardians(pupilId, guardians)),
    }
    return { file, grants: [identity, record, guardians].filter((grant) => grant !== null) }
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
    const isFamily = !isSchool(grant) || (await this.isGuardianOf(pupil.id))
    const isHidden =
      (isFamily && isContactConfidential) || (await this.hasHiddenGuardian(pupil.id, isFamily))
    if (!isHidden) return { birthDate, ...contact, isContactHidden: false }
    return {
      birthDate,
      contactEmail: null,
      phone: null,
      postalAddress: null,
      isContactHidden: true,
    }
  }

  /**
   * Counts the former and future links too: the pupil can already live with
   * this guardian, or still do. Outside the family, only the other parent of
   * the reader's own children hides the address of a pupil.
   */
  private async hasHiddenGuardian(pupilId: string, isFamily: boolean) {
    const links = Guardianship.query().where({ pupilId })
    if (isFamily) links.whereNot('guardianId', this.rights.personId)
    else links.whereIn('guardianId', [...(await this.listCoParents())])
    const link = await links
      .whereHas('guardian', (guardian) => guardian.where('isContactConfidential', true))
      .first()
    return link !== null
  }

  /**
   * Only the school life and the management see a hidden address, and who lost
   * their access. The teachers, when the school allows it, only see whom to
   * reach. A guardian who works at the school never sees how to reach the
   * others: a colleague answers in their place.
   */
  private async listGuardians(pupilId: string, grant: Grant) {
    const links = await this.guardiansOf(pupilId).preload('guardian')
    const coParents = await this.listCoParents()
    return links
      .filter(({ access }) => isSchool(grant) || access !== 'none')
      .map(({ guardian, access }) => {
        const isContactHidden =
          coParents.has(guardian.id) || (guardian.isContactConfidential && !isSchool(grant))
        const contact = contactOf(guardian)
        return {
          ...describeName(guardian),
          access: isSchool(grant) ? access : null,
          contactEmail: isContactHidden ? null : contact.contactEmail,
          phone: isContactHidden ? null : contact.phone,
          postalAddress: isContactHidden ? null : contact.postalAddress,
          isContactHidden,
        }
      })
      .sort(byName)
  }

  /**
   * True whatever the access and the dates of the link: a parent who lost their
   * access is the first one to hide an address from.
   */
  private async isGuardianOf(pupilId: string) {
    const guardianId = this.rights.personId
    return (await Guardianship.query().where({ pupilId, guardianId }).first()) !== null
  }

  /**
   * Lists those who share a child with the reader, whatever the dates and the
   * access. Their contact details stay hidden on the page of any pupil, such as
   * a half-sibling.
   */
  private async listCoParents(): Promise<Set<string>> {
    const guardianId = this.rights.personId
    const links = await Guardianship.query()
      .whereIn('pupilId', Guardianship.query().where({ guardianId }).select('pupilId'))
      .whereNot({ guardianId })
    return new Set(links.map((link) => link.guardianId))
  }

  private guardiansOf(pupilId: string) {
    return activeOn(Guardianship.query().where({ pupilId }), this.rights.day)
  }
}
