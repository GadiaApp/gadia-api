import type { ImportRow, KnownPerson, PersonRole, Ref } from '#services/import/plan_types'
import { phoneDigits, plain, sameWords } from '#services/import/values'

export interface Identity {
  lastName: string
  firstName: string
  birthDate: string | null
  number: string
  nationalNumber: string | null
  staffNumber: string | null
  email: string
  phone: string
}

export type Match =
  | { kind: 'known'; person: KnownPerson }
  | { kind: 'new' }
  | { kind: 'doubt'; reason: string; candidates: KnownPerson[] }

/**
 * Nobody would read more of them, and each doubt keeps its own list.
 */
const MOST_CANDIDATES = 50

const nameKey = (firstName: string, lastName: string) => `${plain(firstName)}|${plain(lastName)}`

const isSameContact = (person: KnownPerson, { email, phone }: Identity) =>
  (email !== '' && person.contactEmail?.toLowerCase() === email.toLowerCase()) ||
  (phone !== '' && person.phone !== null && phoneDigits(person.phone) === phoneDigits(phone))

const bornKey = (birthDate: string, firstName: string, lastName: string) =>
  `${birthDate}|${plain(firstName)}|${plain(lastName)}`

/**
 * "Jean" and "Paul" for "Jean-Paul": the ways to shorten a name of several words
 */
function shortened(name: string) {
  const words = plain(name).split(' ')
  return words
    .slice(1)
    .flatMap((_, cut) => [words.slice(0, cut + 1).join(' '), words.slice(cut + 1).join(' ')])
}

/**
 * The same person with a shorter first or last name
 */
const shortenedKeys = (birthDate: string, firstName: string, lastName: string) => [
  ...shortened(firstName).map((name) => bornKey(birthDate, name, lastName)),
  ...shortened(lastName).map((name) => bornKey(birthDate, firstName, name)),
]

export const isNew = (ref: Ref) => ref.startsWith('new:')

/**
 * Everybody the import can speak about: those of the school, then those that
 * its lines create. Two people are never merged from their names alone.
 */
export class PeopleIndex {
  private byRef = new Map<Ref, KnownPerson>()
  private byNumber = new Map<string, KnownPerson>()
  private byStaffNumber = new Map<string, KnownPerson>()
  private byNational = new Map<string, KnownPerson>()
  private byName = new Map<string, KnownPerson[]>()

  /**
   * By birth date and name: as it is, and shortened. Comparing everybody born on
   * the same day would take forever with a file whose dates are all the same.
   */
  private byBirth = new Map<string, KnownPerson[]>()
  private byShortBirth = new Map<string, KnownPerson[]>()

  constructor(people: KnownPerson[]) {
    for (const person of people) this.add(person)
  }

  add(person: KnownPerson) {
    this.byRef.set(person.ref, person)
    for (const [role, number] of Object.entries(person.numbers)) {
      this.byNumber.set(`${role} ${number}`, person)
    }
    if (person.staffNumber) this.byStaffNumber.set(person.staffNumber, person)
    if (person.nationalNumber) this.byNational.set(person.nationalNumber, person)
    const lastNames = [person.lastName, person.usageName].filter((name) => name !== null)
    for (const key of new Set(lastNames.map((name) => nameKey(person.firstName, name)))) {
      this.push(this.byName, key, person)
    }
    const { birthDate, firstName, lastName } = person
    if (!birthDate) return
    this.push(this.byBirth, bornKey(birthDate, firstName, lastName), person)
    for (const key of shortenedKeys(birthDate, firstName, lastName)) {
      this.push(this.byShortBirth, key, person)
    }
  }

  get(ref: Ref) {
    return this.byRef.get(ref)
  }

  /**
   * The teachers whose name has a word of this text
   */
  teachersLike(text: string) {
    const words = new Set(plain(text).split(' '))
    const isLike = ({ firstName, lastName, usageName }: KnownPerson) =>
      plain(`${firstName} ${lastName} ${usageName ?? ''}`)
        .split(' ')
        .some((word) => word.length > 1 && words.has(word))
    return [...this.byRef.values()].filter(
      (person) => person.isTeacher && !person.isPupil && isLike(person)
    )
  }

  numbered(role: PersonRole, number: string) {
    return this.byNumber.get(`${role} ${number}`)
  }

  /**
   * The next lines of the files can then find this person by number.
   */
  claimNumber(role: PersonRole, number: string, person: KnownPerson) {
    this.byNumber.set(`${role} ${number}`, person)
  }

  national(number: string) {
    return this.byNational.get(number)
  }

  /**
   * Two pupils cannot have the same national number.
   */
  claimNational(number: string, person: KnownPerson) {
    this.byNational.set(number, person)
  }

  named(firstName: string, lastName: string) {
    return this.byName.get(nameKey(firstName, lastName)) ?? []
  }

  /**
   * The people whose whole name is written in one value, in either order
   */
  written(fullName: string) {
    const words = plain(fullName).split(' ')
    const found = new Set<KnownPerson>()
    for (let cut = 1; cut < words.length; cut++) {
      const [start, end] = [words.slice(0, cut).join(' '), words.slice(cut).join(' ')]
      for (const person of [...this.named(start, end), ...this.named(end, start)]) found.add(person)
    }
    return [...found]
  }

  /**
   * Finds a person by number. A number that belongs to somebody else entirely
   * was given again: only a person can tell.
   */
  private matchNumber(role: PersonRole, who: Identity): Match | null {
    const person = who.number ? this.numbered(role, who.number) : undefined
    return person ? this.confirm(person, who) : null
  }

  /**
   * Tells that a line that finds a person by number speaks of somebody else.
   * What the line leaves empty says nothing.
   */
  contradicts(
    person: KnownPerson,
    { firstName, lastName, birthDate }: Pick<Identity, 'firstName' | 'lastName' | 'birthDate'>
  ) {
    const isBorn = birthDate !== null && person.birthDate === birthDate
    const isFirstName = sameWords(person.firstName, firstName)
    const isLastName = [person.lastName, person.usageName ?? ''].some((name) =>
      sameWords(name, lastName)
    )
    if (plain(firstName) && plain(lastName)) return !(isFirstName && (isLastName || isBorn))
    if (plain(firstName)) return !isFirstName
    if (plain(lastName)) return !isLastName
    return birthDate !== null && !isBorn
  }

  private confirm(person: KnownPerson, who: Identity): Match {
    const isNamed = this.named(who.firstName, who.lastName).includes(person)
    const isBorn = who.birthDate !== null && person.birthDate === who.birthDate
    const isFirstName = sameWords(person.firstName, who.firstName)
    return isNamed || (isBorn && isFirstName)
      ? { kind: 'known', person }
      : { kind: 'doubt', reason: 'NUMBER_REUSED', candidates: [person] }
  }

  /**
   * Those of the same name, without those that another number tells apart
   */
  private namesakes(role: PersonRole, who: Identity) {
    return this.named(who.firstName, who.lastName).filter(
      ({ numbers }) => !who.number || !numbers[role] || numbers[role] === who.number
    )
  }

  findPupil(who: Identity): Match {
    const holder = who.nationalNumber ? this.national(who.nationalNumber) : undefined
    const other = who.number ? this.numbered('pupil', who.number) : undefined
    if (holder && other && holder !== other) return this.doubt('NUMBER_REUSED', [holder, other])
    if (holder) return this.confirm(holder, who)
    const numbered = this.matchNumber('pupil', who)
    if (numbered) return numbered

    const namesakes = this.namesakes('pupil', who).filter(
      ({ wasPupil, birthDate, isGuardian, isTeacher }) =>
        wasPupil || birthDate !== null || (!isGuardian && !isTeacher)
    )
    const isOther = ({ nationalNumber }: KnownPerson) =>
      Boolean(nationalNumber && who.nationalNumber && nationalNumber !== who.nationalNumber)
    const exact = namesakes.filter(({ birthDate }) => birthDate === who.birthDate)
    if (exact.length === 1 && !isOther(exact[0])) return { kind: 'known', person: exact[0] }
    if (exact.some(isOther)) return this.doubt('NATIONAL_NUMBER_DIFFERS', exact)
    const possible = namesakes.filter((person) => !isOther(person))
    if (possible.length > 0) return this.doubt('NAMESAKE', possible)

    const close = this.closeTo(who)
    return close.length > 0 ? this.doubt('CLOSE_NAME', close) : { kind: 'new' }
  }

  /**
   * Those who have this name, as a birth name or in use
   */
  sameName(who: { firstName: string; lastName: string; usageName?: string | null }) {
    return [who.lastName, who.usageName ?? '']
      .filter((name) => plain(name) !== '')
      .flatMap((lastName) => this.named(who.firstName, lastName))
  }

  /**
   * Those who can be this pupil: the same national number, the same name, or a
   * shorter one and the same birth date
   */
  alike(who: {
    firstName: string
    lastName: string
    usageName?: string | null
    birthDate: string
    nationalNumber?: string | null
  }) {
    const holder = who.nationalNumber ? this.national(who.nationalNumber) : undefined
    const close = [who.lastName, who.usageName ?? ''].flatMap((lastName) =>
      this.closeTo({ firstName: who.firstName, lastName, birthDate: who.birthDate })
    )
    const found = [...this.sameName(who), ...close]
    return [...new Set(holder ? [holder, ...found] : found)]
  }

  private closeTo({
    birthDate,
    firstName,
    lastName,
  }: Pick<Identity, 'birthDate' | 'firstName' | 'lastName'>) {
    if (!birthDate) return []
    const longer = this.byShortBirth.get(bornKey(birthDate, firstName, lastName)) ?? []
    const shorter = shortenedKeys(birthDate, firstName, lastName).flatMap(
      (key) => this.byBirth.get(key) ?? []
    )
    return [...new Set([...longer, ...shorter])]
  }

  /**
   * "isLinked" tells who is already a guardian of the pupil of this line.
   */
  findGuardian(who: Identity, isLinked: (ref: Ref) => boolean): Match {
    const numbered = this.matchNumber('guardian', who)
    if (numbered) return numbered

    const namesakes = this.namesakes('guardian', who).filter(({ isPupil }) => !isPupil)
    const linked = namesakes.filter(({ ref }) => isLinked(ref))
    if (linked.length === 1) return { kind: 'known', person: linked[0] }
    const written = namesakes.filter((person) => isNew(person.ref) && isSameContact(person, who))
    if (written.length === 1) return { kind: 'known', person: written[0] }
    return namesakes.length > 0 ? this.doubt('NAMESAKE', namesakes) : { kind: 'new' }
  }

  findTeacher(who: Identity): Match {
    const numbered = this.matchNumber('teacher', who)
    if (numbered) return numbered
    const holder = who.staffNumber ? this.byStaffNumber.get(who.staffNumber) : undefined
    if (holder) return this.confirm(holder, who)

    const namesakes = this.namesakes('teacher', who).filter(({ isPupil }) => !isPupil)
    const recognized = namesakes.filter(({ isNamedTeacher }) => isNamedTeacher)
    if (recognized.length === 1) return { kind: 'known', person: recognized[0] }
    return namesakes.length > 0 ? this.doubt('NAMESAKE', namesakes) : { kind: 'new' }
  }

  private doubt(reason: string, candidates: KnownPerson[]): Match {
    return { kind: 'doubt', reason, candidates: candidates.slice(0, MOST_CANDIDATES) }
  }

  private push(index: Map<string, KnownPerson[]>, key: string, person: KnownPerson) {
    const list = index.get(key)
    if (list) list.push(person)
    else index.set(key, [person])
  }
}

/**
 * Where a person was first written in the files
 */
export const newPersonRef = (role: PersonRole, { fileId, line }: ImportRow): Ref =>
  `new:${role}:${fileId}:${line}`
