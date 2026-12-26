import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Target } from '#contracts/logs'
import type { Grant } from '#contracts/rights'
import {
  BirthDateInvalid,
  NationalNumberTaken,
  PupilElsewhere,
} from '#exceptions/management_exceptions'
import { InvalidLinkDates } from '#exceptions/people_exceptions'
import { GroupNotFound, RightMissing } from '#exceptions/rights_exceptions'
import Person from '#models/person'
import { dayWithin } from '#services/calendar'
import EnrolmentService from '#services/enrolment_service'
import { openGroup } from '#services/group_manager'
import { PeopleIndex } from '#services/import/people_index'
import type { KnownPerson } from '#services/import/plan_types'
import { isLent, refuseLastingGain } from '#services/lasting_gain'
import { byName, describeName } from '#services/names'
import type { NewPerson } from '#services/person_service'
import type { Rights } from '#services/rights_service'

/**
 * Any constant works, as long as nothing else uses it
 */
const NEW_PUPIL_LOCK = 4_711_003

type NewPupil = NewPerson & { birthDate: string }

interface Input {
  classId: string
  person: NewPupil
  from?: string

  /**
   * Those that somebody has seen, and told apart from the new pupil
   */
  notThese: string[]
}

/**
 * A pupil who looks like the new one. "leftOn" is only given for a former pupil.
 */
interface Namesake {
  id: string
  firstName: string
  lastName: string
  birthDate: string | null
  className: string
  leftOn: string | null
  hasSameNumber: boolean
}

interface Writers {
  log: (target: Target, grants: Grant[]) => Promise<void>
  shows: (grants: Grant[]) => void
}

const asKnown = (person: Person): KnownPerson => ({
  ref: person.id,
  lastName: person.lastName,
  firstName: person.firstName,
  usageName: person.usageName,
  birthDate: person.birthDate,
  nationalNumber: person.nationalNumber,
  birthPlace: null,
  staffNumber: null,
  contactEmail: null,
  phone: null,
  postalAddress: null,
  isContactConfidential: true,
  isPupil: true,
  wasPupil: true,
  isGuardian: false,
  isTeacher: false,
  isNamedTeacher: false,
  numbers: {},
})

/**
 * Creates a pupil by hand, in a class. Somebody who looks like a pupil of the
 * school, even a former one, is shown first: two records of the same pupil are
 * hard to join later.
 */
export default class PupilCreation {
  constructor(
    private rights: Rights,
    private trx: TransactionClientContract,
    private writers: Writers
  ) {}

  /**
   * Returns the new pupil, or nobody and those who look like them.
   */
  async create({
    classId,
    person,
    from,
    notThese,
  }: Input): Promise<{ id: string | null; namesakes: Namesake[] }> {
    const { rights, trx } = this
    if (!rights.can('person.update')) throw new RightMissing()
    const grants = await this.explain(classId)
    const { group, year } = await openGroup(classId, trx, 'class')
    if (grants.some(isLent)) await refuseLastingGain(rights, group, trx)
    if (person.birthDate >= rights.day) throw new BirthDateInvalid()
    const day = from ?? dayWithin(year, rights.day)
    if (day < year.startsOn || day > year.endsOn) throw new InvalidLinkDates()

    await trx.rawQuery('select pg_advisory_xact_lock(?)', [NEW_PUPIL_LOCK])
    const namesakes = await this.findNamesakes(person, new Set(notThese))
    if (namesakes.length > 0) return { id: null, namesakes }

    const { id } = await Person.create(person, { client: trx })
    await new EnrolmentService().enrol({ pupilId: id, groupId: classId, from: day }, trx)
    await this.writers.log({ kind: 'pupil', id }, grants)
    await this.writers.log({ kind: 'group', id: classId }, grants)
    return { id, namesakes: [] }
  }

  private async explain(classId: string): Promise<Grant[]> {
    const grants: Grant[] = []
    for (const action of ['pupil.enrol', 'person.update'] as const) {
      const grant = await this.rights.explainGroup(action, classId, true, this.trx)
      if (!grant) throw new GroupNotFound(classId)
      grants.push(grant)
    }
    return grants
  }

  /**
   * Only shows the pupils whose record can be read. The others count by their name
   * alone: an answer that changes with the birth date would let somebody guess it.
   */
  private async findNamesakes(person: NewPupil, told: Set<string>) {
    const pupils = await Person.query({ client: this.trx })
      .whereHas('enrolments', () => {})
      .orderBy('id')
    const index = new PeopleIndex(pupils.map(asKnown))
    const alike = new Set(index.alike(person).map(({ ref }) => ref))
    const ids = [...alike].filter((id) => !told.has(id))
    const holder = pupils.find(
      ({ nationalNumber }) => nationalNumber !== null && nationalNumber === person.nationalNumber
    )
    const visible = await this.readable([...alike])
    if (holder && (told.has(holder.id) || !visible.has(holder.id))) throw new NationalNumberTaken()

    const hidden = index.sameName(person).find(({ ref }) => !visible.has(ref))
    if (hidden) throw new PupilElsewhere(hidden.ref)
    return this.describe(
      ids.filter((id) => visible.has(id)),
      person
    )
  }

  private async describe(ids: string[], { nationalNumber }: NewPupil): Promise<Namesake[]> {
    if (ids.length === 0) return []
    const { rights, trx: client } = this
    const people = await Person.query({ client })
      .whereIn('id', ids)
      .preload('enrolments', (links) => links.orderBy('startsOn', 'desc').preload('group'))
    this.writers.shows([
      ...(await rights.explainAll('pupil.enrol', ids, client)),
      ...(await rights.explainAll('pupil.record', ids, client)),
    ])
    return people
      .map((pupil) => {
        const last =
          pupil.enrolments.find(({ group }) => group.kind === 'class') ?? pupil.enrolments[0]
        const hasLeft = pupil.enrolments.every(
          ({ endsOn }) => endsOn !== null && endsOn < rights.day
        )
        return {
          ...describeName(pupil),
          birthDate: pupil.birthDate,
          className: last.group.name,
          leftOn: hasLeft ? last.endsOn : null,
          hasSameNumber: nationalNumber ? pupil.nationalNumber === nationalNumber : false,
        }
      })
      .sort(byName)
  }

  private async readable(ids: string[]) {
    const people = await Person.query({ client: this.trx })
      .whereIn('id', ids)
      .where(this.rights.pupils('pupil.enrol'))
      .where(this.rights.pupils('pupil.record'))
      .select('id')
    return new Set(people.map(({ id }) => id))
  }
}
