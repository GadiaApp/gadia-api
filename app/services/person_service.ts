import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Author } from '#contracts/logs'
import {
  BirthDateRefused,
  NationalNumberTaken,
  PersonChoice,
} from '#exceptions/management_exceptions'
import Enrolment from '#models/enrolment'
import Person from '#models/person'
import SecurityLog from '#services/security_log'
import { sealStaffNumber } from '#services/staff_number'

export interface PersonChange {
  firstName?: string
  lastName?: string
  usageName?: string | null
  birthDate?: string | null
  nationalNumber?: string | null
  birthPlace?: string | null
  staffNumber?: string | null
  contactEmail?: string | null
  phone?: string | null
  postalAddress?: string | null
  isContactConfidential?: boolean
}

export type NewPerson = PersonChange & { firstName: string; lastName: string }

/**
 * Writes the records of people. The caller has already checked who can do it.
 */
export default class PersonService {
  constructor(
    private author: Author,
    private trx: TransactionClientContract
  ) {}

  async update(id: string, change: PersonChange) {
    const { trx: client } = this
    const person = await Person.query({ client }).where({ id }).firstOrFail()
    if (change.birthDate || change.nationalNumber || change.birthPlace) {
      const enrolment = await Enrolment.query({ client }).where('pupilId', id).first()
      if (!enrolment) throw new BirthDateRefused()
    }
    if (change.nationalNumber) await this.refuseTaken(id, change.nationalNumber)
    const wasConfidential = person.isContactConfidential
    const { staffNumber } = change
    const sealed = staffNumber ? sealStaffNumber(id, staffNumber) : staffNumber
    await person.merge({ ...change, ...(sealed !== undefined && { staffNumber: sealed }) }).save()
    if (person.isContactConfidential === wasConfidential) return

    const detail = person.isContactConfidential ? 'on' : 'off'
    const entry = { personId: id, detail, ...this.author }
    await new SecurityLog().record({ kind: 'confidentiality_changed', ...entry }, client)
  }

  private async refuseTaken(id: string, nationalNumber: string) {
    const holder = await Person.query({ client: this.trx })
      .where({ nationalNumber })
      .whereNot('id', id)
      .first()
    if (holder) throw new NationalNumberTaken()
  }

  /**
   * Creates the person who is about to receive a link, or keeps the one who is
   * already known. Nobody is created alone: only links make a person visible.
   */
  async findOrCreate(input: { personId?: string; person?: NewPerson }): Promise<string> {
    const { personId, person } = input
    if (personId && !person) return personId
    if (!person || personId) throw new PersonChoice()

    const { id } = await Person.create(person, { client: this.trx })
    return id
  }
}
