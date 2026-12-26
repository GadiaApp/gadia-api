import type { PeopleFilters } from '#contracts/people'
import type { ExportedList, ExtraColumns } from '#contracts/exports'
import type { Grant } from '#contracts/rights'
import type { Role } from '#contracts/session'
import Course from '#models/course'
import Guardianship from '#models/guardianship'
import Person from '#models/person'
import SchoolYear from '#models/school_year'
import { StructureNotFound } from '#exceptions/structure_exceptions'
import { activeOn, dayWithin } from '#services/calendar'
import { listCourses } from '#services/course_directory'
import GroupDirectory from '#services/group_directory'
import PeopleDirectory from '#services/people_directory'
import { findProtectedContacts } from '#services/protected_contacts'
import PupilRecords from '#services/pupil_records'
import type { Rights } from '#services/rights_service'
import { type CellValue, writeAddress, writePhone, writeSpreadsheet } from '#services/spreadsheet'

const ROLE_NAMES: Record<Role, string> = {
  pupil: 'Élève',
  guardian: 'Responsable',
  teacher: 'Enseignant',
  supervisor: 'Surveillant',
  school_life: 'Vie scolaire',
  management: 'Direction',
  admin: 'Administrateur',
}

const ACCOUNT_NAMES = {
  none: 'Sans compte',
  pending: 'Jamais activé',
  active: 'Actif',
  disabled: 'Désactivé',
}

/**
 * An address that protects somebody stays in Gadia: nobody controls where a
 * file goes.
 */
const PROTECTED = 'Confidentiel'
const HIDDEN = 'Masqué'
const CONTACT_HEADERS = ['Téléphone', 'E-mail', 'Adresse']

interface Contact {
  phone: string | null
  contactEmail: string | null
  postalAddress: string | null
  isContactHidden: boolean
}

interface Export {
  file: ExportedList
  grants: Grant[]
  rowCount: number
}

/**
 * "2026-12-26" gives "26/12/2026", that a spreadsheet reads as a date
 */
const writeDay = (day: string | null) => day && day.split('-').reverse().join('/')

/**
 * "2 h 30", from a number of minutes
 */
function writeDuration(minutes: number | null) {
  if (minutes === null) return null
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60]
  if (!hours) return `${rest} min`
  return rest ? `${hours} h ${String(rest).padStart(2, '0')}` : `${hours} h`
}

/**
 * Returns a function that writes how to reach somebody, once it knows who is
 * protected among them
 */
async function contactWriter(personIds: string[]) {
  const { contacts, addresses } = await findProtectedContacts(personIds)
  return (id: string | undefined, contact: Contact | undefined): CellValue[] => {
    if (!id || !contact) return ['', '', '']
    if (contact.isContactHidden) return [HIDDEN, HIDDEN, HIDDEN]
    if (contacts.has(id)) return [PROTECTED, PROTECTED, PROTECTED]
    return [
      writePhone(contact.phone),
      contact.contactEmail,
      addresses.has(id) ? PROTECTED : writeAddress(contact.postalAddress),
    ]
  }
}

/**
 * Leaves out a guardian who lost their access, and one whose access has not
 * started. Only the school life and the management know of the latter.
 */
const isPresent = ({ access, next }: { access: string | null; next: object | null }) =>
  access !== 'none' && !(access === null && next)

const asFileName = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

/**
 * Writes the lists of the pages for a spreadsheet. A column to ask for stays
 * empty for the pupils whom the reader has no such right on.
 */
export default class ListExports {
  private records: PupilRecords

  constructor(private rights: Rights) {
    this.records = new PupilRecords(rights)
  }

  async people(filters: PeopleFilters, extras: ExtraColumns): Promise<Export> {
    const people = await new PeopleDirectory(this.rights).listAll(filters)
    const isAsked = extras.contacts || extras.nationalNumber
    const persons = isAsked
      ? await Person.query().whereIn(
          'id',
          people.map(({ id }) => id)
        )
      : []
    const own = await this.records.recordsOf(persons)
    const asGuardian = await this.guardianContacts(
      extras.contacts ? persons.map(({ id }) => id) : []
    )
    const writeContact = await contactWriter(persons.map(({ id }) => id))
    const headers = [
      'Nom',
      'Prénom',
      'Type',
      'Classe ou fonction',
      'Compte',
      ...(extras.nationalNumber ? ['INE'] : []),
      ...(extras.contacts ? CONTACT_HEADERS : []),
    ]
    const rows = people.map((person) => {
      const record = own.records.get(person.id)
      const functions = person.functions.flatMap(({ levels }) => levels)
      return [
        person.lastName,
        person.firstName,
        person.roles.map((role) => ROLE_NAMES[role]).join(', '),
        [...person.classes, ...person.subjects, ...functions].join(', '),
        ACCOUNT_NAMES[person.account?.status ?? 'none'],
        ...(extras.nationalNumber ? [record?.nationalNumber ?? null] : []),
        ...(extras.contacts
          ? writeContact(person.id, record ?? asGuardian.contacts.get(person.id))
          : []),
      ]
    })
    return this.finish(
      'Personnes',
      [headers, ...rows],
      [...own.grants.values(), ...asGuardian.grants]
    )
  }

  async pupils(groupId: string, extras: ExtraColumns): Promise<Export> {
    const sheet = await new GroupDirectory(this.rights).read(groupId)
    const ids = sheet.pupils.map(({ id }) => id)
    const needsRecord = extras.contacts || extras.nationalNumber
    const own = await this.records.recordsOf(
      needsRecord ? await Person.query().whereIn('id', ids) : []
    )
    const family = await this.records.guardiansOf(extras.guardians ? ids : [])
    const guardiansOf = (id: string) => (family.guardians.get(id) ?? []).filter(isPresent)
    const guardianIds = ids.flatMap((id) => guardiansOf(id).map((guardian) => guardian.id))
    const writeContact = await contactWriter([...ids, ...guardianIds])
    const columns = Math.max(0, ...ids.map((id) => guardiansOf(id).length))
    const numbers = Array.from({ length: columns }, (_, index) => index)
    const headers = [
      'Nom',
      'Prénom',
      sheet.kind === 'class' ? 'Groupes' : 'Classe et autres groupes',
      'Arrivée',
      'Départ',
      ...(extras.nationalNumber ? ['INE'] : []),
      ...(extras.contacts ? CONTACT_HEADERS : []),
      ...numbers.flatMap((index) =>
        ['Responsable', ...CONTACT_HEADERS].map((name) => `${name} ${index + 1}`)
      ),
    ]
    const rows = sheet.pupils.map((pupil) => {
      const record = own.records.get(pupil.id)
      const guardians = guardiansOf(pupil.id)
      return [
        pupil.lastName,
        pupil.firstName,
        pupil.others.map(({ name }) => name).join(', '),
        writeDay(pupil.arrivedOn),
        writeDay(pupil.leavesOn),
        ...(extras.nationalNumber ? [record?.nationalNumber ?? null] : []),
        ...(extras.contacts ? writeContact(pupil.id, record) : []),
        ...numbers.flatMap((index) => {
          const guardian = guardians.at(index)
          return [
            guardian ? `${guardian.lastName} ${guardian.firstName}` : null,
            ...writeContact(guardian?.id, guardian),
          ]
        }),
      ]
    })
    const shown = await this.rights.explainAll('pupil.identity', ids)
    const used = [...shown, ...own.grants.values(), ...family.grants.values()]
    return this.finish(sheet.name, [headers, ...rows], used)
  }

  async courses(yearId: string): Promise<Export> {
    const year = await SchoolYear.find(yearId)
    if (!year) throw new StructureNotFound()
    const day = dayWithin(year, this.rights.day)
    const courses = await listCourses(Course.query().where({ schoolYearId: yearId }))
    const rows = courses.map(({ subject, groups, weeklyMinutes, teachers }) => [
      subject.name,
      groups.map(({ name }) => name).join(', '),
      writeDuration(weeklyMinutes),
      teachers
        .filter(({ startsOn, endsOn }) => startsOn <= day && (!endsOn || endsOn >= day))
        .map(({ teacher }) => `${teacher.firstName} ${teacher.lastName}`)
        .join(', '),
    ])
    const headers = ['Matière', 'Classes et groupes', 'Durée par semaine', 'Professeurs']
    return this.finish(`Enseignements ${year.name}`, [headers, ...rows], [])
  }

  /**
   * How to reach the guardians of a list, through the pupils that the reader
   * can see the guardians of. One pupil is enough to show an address, and one is
   * enough to hide it.
   */
  private async guardianContacts(personIds: string[]) {
    const links = await activeOn(
      Guardianship.query().whereIn('guardianId', personIds).whereNot('access', 'none'),
      this.rights.day
    )
    const pupilIds = [...new Set(links.map(({ pupilId }) => pupilId))]
    const { guardians, grants } = await this.records.guardiansOf(pupilIds)
    const contacts = new Map<string, Contact>()
    for (const { pupilId, guardianId } of links) {
      const found = guardians.get(pupilId)?.find(({ id }) => id === guardianId)
      if (found && !contacts.get(guardianId)?.isContactHidden) contacts.set(guardianId, found)
    }
    return { contacts, grants: [...grants.values()] }
  }

  private finish(name: string, table: CellValue[][], grants: Grant[]): Export {
    const fileName = `${asFileName(name)}-${this.rights.day}.csv`
    return {
      file: { fileName, content: writeSpreadsheet(table) },
      grants,
      rowCount: table.length - 1,
    }
  }
}
