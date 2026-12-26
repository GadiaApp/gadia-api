import { type Grant, seesProtected } from '#contracts/rights'
import Guardianship from '#models/guardianship'
import type Person from '#models/person'
import { activeOn } from '#services/calendar'
import FamilyService from '#services/family_service'
import { byName, describeName } from '#services/names'
import { groupBy } from '#services/group_by'
import type { Rights } from '#services/rights_service'

const isSchool = ({ scope }: Grant) => scope.kind === 'school'

const contactOf = ({ contactEmail, phone, postalAddress }: Person) => ({
  contactEmail,
  phone,
  postalAddress,
})

const NO_CONTACT = { contactEmail: null, phone: null, postalAddress: null }

/**
 * Reads the records of pupils and of their guardians, within the rights of the
 * reader on each pupil. The file of one pupil and the exports of a whole list
 * follow these same rules.
 */
export default class PupilRecords {
  constructor(
    private rights: Rights,
    private family = new FamilyService()
  ) {}

  /**
   * A pupil often lives at the address of a guardian who hides it: families
   * then see no address. A family can share the session of the pupil, so the
   * pupil does not see it either.
   */
  async recordsOf(pupils: Person[]) {
    const grants = await this.rights.explainEach(
      'pupil.record',
      pupils.map(({ id }) => id)
    )
    const protectedIds = await this.withHiddenGuardian([...grants.keys()])
    for (const { id, isContactConfidential } of pupils) {
      if (isContactConfidential && grants.has(id)) protectedIds.add(id)
    }
    const relatives = await this.family.relativesOf(this.rights.personId)
    const records = new Map(
      pupils
        .filter(({ id }) => grants.has(id))
        .map((pupil) => {
          const isForSchool = isSchool(grants.get(pupil.id)!)
          const isShown = isForSchool && !relatives.has(pupil.id)
          const isContactHidden = !isShown && protectedIds.has(pupil.id)
          return [
            pupil.id,
            {
              birthDate: pupil.birthDate,
              nationalNumber: isForSchool ? pupil.nationalNumber : null,
              birthPlace: isForSchool ? pupil.birthPlace : null,
              ...(isContactHidden ? NO_CONTACT : contactOf(pupil)),
              isContactHidden,
            },
          ] as const
        })
    )
    return { records, grants }
  }

  /**
   * Only the school life and the management see a hidden address, and who lost
   * their access or will. The supervisors, and the teachers when the school allows it,
   * only see whom to reach. Someone who works at the school never sees how to reach their
   * own family: a colleague answers in their place.
   */
  async guardiansOf(pupilIds: string[]) {
    const { day } = this.rights
    const grants = await this.explainGuardians(pupilIds)
    const links = await activeOn(
      Guardianship.query().whereIn('pupilId', [...grants.keys()]),
      day
    ).preload('guardian')
    const forSchool = [...grants].filter(([, grant]) => seesProtected(grant)).map(([id]) => id)
    const later = await this.plannedFor(forSchool)
    const relatives = await this.family.relativesOf(this.rights.personId)
    const [currentOf, plannedOf] = [links, later].map((all) => groupBy(all, (link) => link.pupilId))
    const guardians = new Map(
      [...grants].map(([pupilId, grant]) => {
        const current = currentOf(pupilId)
        const planned = plannedOf(pupilId)
        const known = new Set(current.map(({ guardianId }) => guardianId))
        const described = [
          ...current,
          ...planned.filter(({ guardianId }) => !known.has(guardianId)),
        ]
          .filter(({ access }) => seesProtected(grant) || access !== 'none')
          .map(({ guardian, access, startsOn }) => {
            const next = planned.find(({ guardianId }) => guardianId === guardian.id)
            const isContactHidden =
              relatives.has(guardian.id) ||
              (guardian.isContactConfidential && !seesProtected(grant))
            return {
              ...describeName(guardian),
              access: seesProtected(grant) && startsOn <= day ? access : null,
              next: next ? { access: next.access, from: next.startsOn } : null,
              ...(isContactHidden ? NO_CONTACT : contactOf(guardian)),
              isContactHidden,
            }
          })
          .sort(byName)
        return [pupilId, described] as const
      })
    )
    return { guardians, grants }
  }

  /**
   * A right that shows more comes first, even when it is lent: a supervisor who
   * takes the place of a colleague needs what the colleague sees.
   */
  private async explainGuardians(pupilIds: string[]) {
    const { rights } = this
    const all = await rights.explainEach('pupil.guardians', pupilIds)
    const more = await rights.explainEach('pupil.guardians', pupilIds, undefined, seesProtected)
    return new Map([...all, ...more])
  }

  /**
   * Counts the former and future links too: the pupil can already live with
   * this guardian, or still do.
   */
  private async withHiddenGuardian(pupilIds: string[]) {
    const links = await Guardianship.query()
      .whereIn('pupilId', pupilIds)
      .whereNot('guardianId', this.rights.personId)
      .whereHas('guardian', (guardian) => guardian.where('isContactConfidential', true))
    return new Set(links.map(({ pupilId }) => pupilId))
  }

  /**
   * Finds the next change of each guardian, those to come included
   */
  private async plannedFor(pupilIds: string[]) {
    const links = await Guardianship.query()
      .whereIn('pupilId', pupilIds)
      .where('startsOn', '>', this.rights.day)
      .preload('guardian')
      .orderBy('startsOn')
    const first = new Map<string, Guardianship>()
    for (const link of links) {
      const key = `${link.pupilId} ${link.guardianId}`
      if (!first.has(key)) first.set(key, link)
    }
    return [...first.values()]
  }
}
