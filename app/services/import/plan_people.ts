import type { GuardianAccess } from '#models/guardianship'
import { type Identity, type Match, newPersonRef, PeopleIndex } from '#services/import/people_index'
import type { PlanDraft } from '#services/import/plan_draft'
import { isWritable, type Place, sortedWords } from '#services/import/plan_structure'
import type { StructurePlanner } from '#services/import/plan_structure'
import type {
  ImportedPerson,
  ImportRow,
  ItemSubject,
  KnownPerson,
  PersonRole,
  Ref,
} from '#services/import/plan_types'
import {
  ACCESSES,
  hasStaffNumber,
  isLastDay,
  phoneDigits,
  plain,
  readAccess,
  readBirthDate,
  readList,
  readNationalNumber,
  readStaffNumber,
} from '#services/import/values'

const rankOf = (access: GuardianAccess | null) => ACCESSES.indexOf(access ?? 'none')
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>.]+(?:\.[^\s@,;<>.]+)+$/

const CONTACT = ['contactEmail', 'phone', 'postalAddress'] as const
const FIELDS = [
  'lastName',
  'firstName',
  'usageName',
  'birthDate',
  'nationalNumber',
  'birthPlace',
  ...CONTACT,
] as const

/**
 * Only written for pupils
 */
const OF_PUPILS = ['birthDate', 'nationalNumber', 'birthPlace']
type PersonField = (typeof FIELDS)[number]
const PRIVATE = new Set<PersonField>([...CONTACT, 'nationalNumber', 'birthPlace'])
type PersonValues = ImportedPerson

const nameOf = ({ firstName, lastName }: { firstName: string; lastName: string }) =>
  `${firstName} ${lastName}`.trim()
const shownName = ({ firstName, lastName, usageName }: KnownPerson) =>
  `${firstName} ${usageName || lastName}`

/**
 * Two ways to write the same value give the same text.
 */
function plainValue(field: PersonField, value: string | null) {
  if (!value) return ''
  if (field === 'phone') return phoneDigits(value)
  if (field === 'contactEmail') return value.toLowerCase()
  return field === 'birthDate' || field === 'nationalNumber' ? value : plain(value)
}

const plainValues = (values: PersonValues) =>
  Object.fromEntries(FIELDS.map((field) => [field, plainValue(field, values[field])]))

const describeCandidate = (person: KnownPerson) => ({
  ref: person.ref,
  name: shownName(person),
  birthDate: person.birthDate,
  isPupil: person.isPupil,
  wasPupil: person.wasPupil,
  isGuardian: person.isGuardian,
  isTeacher: person.isTeacher,
})

const isAnyPupil = ({ isPupil, wasPupil }: KnownPerson) => isPupil || wasPupil

type Resolved = KnownPerson | 'new' | 'doubt' | 'skipped'

/**
 * What the files say of the pupils, their guardians and the teachers
 */
export class PeoplePlanner {
  readonly people: PeopleIndex

  /**
   * Why the teacher of a line cannot be used, by name and by number. A course
   * must never go to somebody else who has the same one.
   */
  readonly waitingTeachers = new Map<string, string>()
  private waitingPupils = new Map<string, string>()
  private seenPupils = new Set<Ref>()
  private links = new Map<string, { access: GuardianAccess; isEnded: boolean }>()
  private classes = new Map<string, string>()
  private arrivals = new Map<string, string>()
  private departures = new Map<Ref, string>()
  private memberships = new Set<string>()
  private groupNames = new Map<string, string>()

  constructor(
    private draft: PlanDraft,
    private structure: StructurePlanner
  ) {
    const { people, guardianships, enrolments, groups } = draft.state
    this.people = new PeopleIndex(people)
    for (const { pupilId, guardianId, ...link } of guardianships) {
      this.links.set(`${pupilId}:${guardianId}`, link)
    }
    for (const { id, name } of groups) this.groupNames.set(id, name)
    for (const { pupilId, groupId, kind, startsOn } of enrolments) {
      if (kind === 'class') {
        this.classes.set(pupilId, groupId)
        this.arrivals.set(pupilId, startsOn)
      } else this.memberships.add(`${pupilId}:${groupId}`)
    }
  }

  planPupils(rows: ImportRow[]) {
    for (const row of rows) this.planPupil(row)
    if (rows.length > 0) this.listAbsents()
  }

  private planPupil(row: ImportRow) {
    const { draft } = this
    const who = this.identityOf(row)
    const label = nameOf(who)
    const waitAs = (reason: string) => {
      for (const key of this.pupilKeys(who)) this.waitingPupils.set(key, reason)
    }
    const refuse = (reason: string, value?: string) => {
      waitAs('PUPIL_IN_ERROR')
      draft.refuse('pupil', row, label, reason, value)
    }
    const problem = this.checkPerson(row)
    if (problem) return refuse(...problem)
    const { birthDate: typed = '' } = row.values
    if (!typed) return refuse('BIRTH_DATE_MISSING')
    if (!who.birthDate) return refuse('BIRTH_DATE_UNREADABLE', typed)

    const match = this.people.findPupil(who)
    const { leftOn: departure = '' } = row.values
    const leftOn = readBirthDate(departure, draft.state.day)
    if (leftOn) {
      waitAs('PUPIL_GONE')
      return this.leave(row, label, match, leftOn)
    }

    const found = this.resolve('pupil', row, who, match)
    if (typeof found === 'object') {
      if (this.seenPupils.has(found.ref)) return draft.refuse('pupil', row, label, 'DUPLICATE')
      this.seenPupils.add(found.ref)
    }
    if (found === 'doubt') return waitAs('PUPIL_IN_DOUBT')
    if (found === 'skipped') return waitAs('PUPIL_SKIPPED')

    if (found !== 'new') {
      const isTeaching = !draft.state.isAdmin && found.isTeacher && !found.isPupil
      if (isTeaching || this.isOnlyStaff(found)) return refuse('STAFF_PERSON')
      this.rememberNumber('pupil', found, who)
    }

    const { nationalNumber } = who
    const holder = nationalNumber ? this.people.national(nationalNumber) : undefined
    if (holder && holder !== found) return refuse('NATIONAL_NUMBER_TAKEN', nationalNumber!)
    if (nationalNumber && found !== 'new') this.people.claimNational(nationalNumber, found)

    const places = this.readPlaces(row)
    if ('reason' in places) return refuse(places.reason, places.value)
    if (found === 'new') {
      if (!places.inClass && places.groups.length === 0) return refuse('PLACE_MISSING')
      return this.addPupil(row, who, places)
    }
    if (this.draft.state.relatives.has(found.ref)) return this.noteRelative(row, found, places)
    if (places.inClass || places.groups.length > 0) found.isPupil = true
    this.changePupil(row, found, places)
  }

  /**
   * A pupil who has left is not created. If the school still has them, they come
   * with those who are absent, and the school decides.
   */
  private leave(row: ImportRow, label: string, match: Match, leftOn: string) {
    const isEnrolled = match.kind === 'known' && this.classes.has(match.person.ref)
    if (isEnrolled) this.departures.set(match.person.ref, leftOn)
    else {
      const target = { subject: 'pupil', action: 'note', reason: 'PUPIL_GONE' } as const
      this.draft.add({ ...target, row, label, values: { leftOn } })
    }
  }

  /**
   * The screens leave them to the administrator too: a link would open the
   * record of a colleague to whoever creates it.
   */
  private isOnlyStaff({ wasPupil, isGuardian }: KnownPerson) {
    return !this.draft.state.isAdmin && !wasPupil && !isGuardian
  }

  private addPupil(row: ImportRow, who: Identity, { inClass, groups }: Places) {
    const person = this.addPerson('pupil', row, who)
    this.seenPupils.add(person.ref)
    for (const { ref } of groups) this.memberships.add(`${person.ref}:${ref}`)
    this.draft.remember(person.ref, { [this.classField]: plain(inClass?.name ?? '') })
    this.draft.add({
      subject: 'pupil',
      action: 'add',
      row,
      ref: person.ref,
      label: nameOf(who),
      values: {
        person: this.valuesOf(row, who),
        classRef: inClass?.ref ?? null,
        className: inClass?.name ?? null,
        groups: groups.map(({ ref, name }) => ({ ref, name })),
      },
    })
  }

  /**
   * A colleague takes care of the family of the author, their class included.
   */
  private noteRelative(row: ImportRow, person: KnownPerson, { inClass, groups }: Places) {
    const isMoved =
      (inClass && inClass.ref !== this.classes.get(person.ref)) ||
      groups.some(({ ref }) => !this.memberships.has(`${person.ref}:${ref}`))
    if (!isMoved && !this.isTold(this.differences(row, person))) return
    const target = { subject: 'pupil', ref: person.ref, label: shownName(person), row } as const
    this.draft.add({ ...target, action: 'note', reason: 'OWN_FAMILY' })
  }

  /**
   * Tells that the file speaks of a record that this person cannot change. A
   * private value counts even when it is right: saying nothing would confirm a
   * guess.
   */
  private isTold(fields: { field: PersonField; plainFile: string; plainSchool: string }[]) {
    return fields.some(
      ({ field, plainFile, plainSchool }) =>
        plainFile !== '' && (PRIVATE.has(field) || plainFile !== plainSchool)
    )
  }

  private changePupil(row: ImportRow, person: KnownPerson, { inClass, groups }: Places) {
    const { draft } = this
    const label = shownName(person)
    const target = { subject: 'pupil', ref: person.ref, label, row } as const
    const former = this.groupNames.get(this.classes.get(person.ref) ?? '')
    const changes = [
      ...this.compareRecord('pupil', row, person),
      ...draft.compare(target, [
        {
          field: 'className',
          rememberedAs: this.classField,
          file: inClass?.name,
          school: former ?? null,
          plainFile: plain(inClass?.name ?? ''),
          plainSchool: plain(former ?? ''),
          ref: inClass?.ref,
        },
      ]),
    ]
    const joined = groups.filter(({ ref }) => !this.memberships.has(`${person.ref}:${ref}`))
    for (const { ref } of joined) this.memberships.add(`${person.ref}:${ref}`)
    if (changes.length === 0 && joined.length === 0) return
    const values = { changes, groups: joined.map(({ ref, name }) => ({ ref, name })) }
    draft.add({ ...target, action: 'change', values })
  }

  /**
   * Nobody is removed because a file forgets them.
   */
  private listAbsents() {
    const { relatives, yearEndsOn } = this.draft.state
    for (const [ref, groupId] of this.classes) {
      const person = this.people.get(ref)
      if (!person || this.seenPupils.has(ref) || relatives.has(ref)) continue
      const key = `absent:pupil:${ref}`
      const choice = this.draft.decisionOn(key) ?? ''
      const since = this.arrivals.get(ref)!
      const values = {
        className: this.groupNames.get(groupId) ?? null,
        since,
        leftOn: this.departures.get(ref) ?? null,
        until: isLastDay(choice, since, yearEndsOn) ? choice : null,
      }
      const label = shownName(person)
      this.draft.add({ key, subject: 'pupil', action: 'absent', ref, label, values })
    }
  }

  planGuardians(rows: ImportRow[]) {
    const seen = new Set<string>()
    const compared = new Set<Ref>()
    for (const row of rows) this.planGuardian(row, seen, compared)
  }

  private planGuardian(row: ImportRow, seen: Set<string>, compared: Set<Ref>) {
    const { draft } = this
    const who = this.identityOf(row)
    const label = nameOf(who)
    const refuse = (reason: string, value?: string) =>
      draft.refuse('guardian', row, label, reason, value)
    const problem = this.checkPerson(row)
    if (problem) return refuse(...problem)
    const { access: typed = '' } = row.values
    const proposed = readAccess(typed)
    if (typed && !proposed) return refuse('ACCESS_UNREADABLE', typed)
    const pupil = this.findPupilOf('guardian', row, label)
    if (!pupil) return

    const { relatives } = draft.state
    const found = this.resolve(
      'guardian',
      row,
      who,
      this.people.findGuardian(who, (ref) => this.links.has(`${pupil.ref}:${ref}`))
    )
    if (found === 'doubt' || found === 'skipped') return
    const isOwn = relatives.has(pupil.ref) || (found !== 'new' && relatives.has(found.ref))
    const pupilName = shownName(pupil)
    if (isOwn) {
      if (found !== 'new' && this.links.has(`${pupil.ref}:${found.ref}`)) return
      const values = { pupil: pupilName }
      draft.add({ subject: 'link', action: 'note', reason: 'OWN_FAMILY', row, label, values })
      return
    }

    if (found !== 'new') {
      if (this.isOnlyStaff(found)) return refuse('STAFF_PERSON')
      this.rememberNumber('guardian', found, who)
    }

    const guardian = found === 'new' ? this.addGuardian(row, who) : found
    if (guardian.ref === pupil.ref) return refuse('SAME_PERSON')
    if (found !== 'new' && !compared.has(guardian.ref)) this.changeGuardian(row, guardian)
    compared.add(guardian.ref)

    const key = `${pupil.ref}:${guardian.ref}`
    if (seen.has(key)) return refuse('DUPLICATE')
    seen.add(key)
    this.planLink(row, pupil, guardian, proposed)
  }

  /**
   * An import never raises an access, nor opens again a link that has ended.
   */
  private planLink(
    row: ImportRow,
    pupil: KnownPerson,
    guardian: KnownPerson,
    proposed: GuardianAccess | null
  ) {
    const { draft } = this
    const link = this.links.get(`${pupil.ref}:${guardian.ref}`)
    const key = `link:${pupil.ref}:${guardian.ref}`
    const label = shownName(guardian)
    const values = { pupil: shownName(pupil), proposed }
    if (link) {
      const isKept = link.isEnded || rankOf(proposed) > rankOf(link.access)
      if (!isKept) return
      const kept = { ...values, access: link.access, isEnded: link.isEnded }
      const reason = 'ACCESS_KEPT'
      draft.add({ key, subject: 'link', action: 'note', reason, row, label, values: kept })
      return
    }
    const choice = draft.decisionOn(key) as GuardianAccess | null
    draft.add({
      key,
      subject: 'link',
      action: 'add',
      row,
      label,
      values: {
        ...values,
        pupilRef: pupil.ref,
        guardianRef: guardian.ref,
        access: choice && ACCESSES.includes(choice) ? choice : null,
      },
    })
  }

  private addGuardian(row: ImportRow, who: Identity) {
    const person = this.addPerson('guardian', row, who)
    const values = { person: { ...this.valuesOf(row, who), birthDate: null } }
    const label = nameOf(who)
    this.draft.add({ subject: 'guardian', action: 'add', row, ref: person.ref, label, values })
    return person
  }

  private changeGuardian(row: ImportRow, person: KnownPerson) {
    const changes = this.compareRecord('guardian', row, person)
    if (changes.length === 0) return
    const target = { subject: 'guardian', ref: person.ref, label: shownName(person), row } as const
    this.draft.add({ ...target, action: 'change', values: { changes } })
  }

  planTeachers(rows: ImportRow[]) {
    const seen = new Set<Ref>()
    for (const row of rows) this.planTeacher(row, seen)
  }

  private planTeacher(row: ImportRow, seen: Set<Ref>) {
    const { draft, structure } = this
    const who = this.identityOf(row)
    const label = nameOf(who)
    const waitAs = (reason: string) => {
      this.waitingTeachers.set(sortedWords(label), reason)
      if (who.number) this.waitingTeachers.set(who.number, reason)
    }
    const problem = this.checkPerson(row)
    if (problem) {
      waitAs('TEACHER_IN_ERROR')
      return draft.refuse('teacher', row, label, ...problem)
    }
    const names = readList(row.values.subjects ?? '')
    const wrong = names.find((name) => !structure.isSubjectName(name))
    if (wrong) return draft.refuse('teacher', row, label, 'SUBJECT_MISSING', wrong)

    const found = this.resolve('teacher', row, who, this.people.findTeacher(who))
    if (found === 'doubt') return waitAs('TEACHER_IN_DOUBT')
    if (found === 'skipped') return waitAs('TEACHER_SKIPPED')
    if (found !== 'new' && found.isPupil) {
      waitAs('TEACHER_IN_ERROR')
      return draft.refuse('teacher', row, label, 'TEACHER_REFUSED')
    }
    if (found !== 'new' && seen.has(found.ref)) {
      return draft.refuse('teacher', row, label, 'DUPLICATE')
    }
    const subjects = names.map((name) => structure.findSubject(name, row))
    if (found === 'new') {
      const person = this.addPerson('teacher', row, who)
      seen.add(person.ref)
      draft.memory.teachers.push(person.ref)
      const values = { person: { ...this.valuesOf(row, who), birthDate: null }, subjects }
      draft.add({ subject: 'teacher', action: 'add', row, ref: person.ref, label, values })
      return
    }
    seen.add(found.ref)
    this.rememberNumber('teacher', found, who)
    this.changeTeacher(row, found, subjects)
  }

  /**
   * The record of a colleague belongs to the administrator. An import only adds
   * what they can teach, which gives no access, and a missing staff number.
   */
  private changeTeacher(
    row: ImportRow,
    person: KnownPerson,
    subjects: { ref: Ref; name: string }[]
  ) {
    const { draft } = this
    const { subjectTeachers } = draft.state
    const target = { subject: 'teacher', ref: person.ref, label: shownName(person), row } as const
    draft.memory.teachers.push(person.ref)
    const staffNumber = readStaffNumber(row.values.staffNumber ?? '')
    const isOwn = draft.state.relatives.has(person.ref)
    const isNumberAdded = staffNumber !== null && person.staffNumber === null && !isOwn
    const isNumberKept = staffNumber !== null && !isNumberAdded
    if (isNumberKept || this.isTold(this.differences(row, person)))
      draft.add({ ...target, action: 'note', reason: 'STAFF_RECORD' })
    const added = subjects.filter(({ ref }) => !subjectTeachers.has(`${ref} ${person.ref}`))
    const isNewTeacher = !person.isTeacher
    person.isTeacher = true
    if (added.length === 0 && !isNewTeacher && !isNumberAdded) return
    const changes = isNumberAdded ? [{ field: 'staffNumber', from: null, to: staffNumber }] : []
    draft.add({ ...target, action: 'change', values: { changes, subjects: added } })
  }

  /**
   * Adds the head teachers of the classes, and never removes one. It gives no
   * right. Whoever teaches nothing yet cannot be one, as on the screens.
   */
  planHeadTeachers(rows: ImportRow[]) {
    const { draft, structure } = this
    const seen = new Set(draft.state.headTeachers)
    for (const row of rows) {
      const { teacher = '', teacherOrigin = '', className = '' } = row.values
      const place = structure.findPlace('class', className)
      const label = `${teacher}, ${place?.name ?? className}`
      const person = this.people.numbered('teacher', teacherOrigin)
      const target = { subject: 'head_teacher', row, label } as const
      if (!place) draft.refuse('head_teacher', row, label, 'CLASS_UNKNOWN', className)
      else if (this.waitingTeachers.has(teacherOrigin)) {
        draft.add({ ...target, action: 'held', reason: this.waitingTeachers.get(teacherOrigin) })
      } else if (!person || !person.isTeacher || person.isPupil) {
        draft.refuse('head_teacher', row, label, 'TEACHER_UNKNOWN', teacher)
      } else if (seen.has(`${place.ref} ${person.ref}`)) continue
      else if (!structure.teaching.has(person.ref)) {
        draft.add({ ...target, action: 'note', reason: 'TEACHER_WITHOUT_COURSE' })
      } else {
        seen.add(`${place.ref} ${person.ref}`)
        const teachers = [{ ref: person.ref, name: shownName(person) }]
        draft.add({ ...target, action: 'add', values: { groupRef: place.ref, teachers } })
      }
    }
  }

  planMemberships(rows: ImportRow[]) {
    const { draft, structure } = this
    for (const row of rows) {
      const { group: name = '', pupilFirstName = '', pupilLastName = '' } = row.values
      const typed = nameOf({ firstName: pupilFirstName, lastName: pupilLastName })
      const label = [typed, name].filter(Boolean).join(', ')
      const group = structure.findPlace('group', name)
      if (row.isBroken) draft.refuse('membership', row, label, 'LINE_BROKEN')
      else if (!group) draft.refuse('membership', row, label, 'GROUP_UNKNOWN', name)
      else if (group.isClosed) draft.refuse('membership', row, label, 'GROUP_CLOSED', name)
      else {
        const pupil = this.findPupilOf('membership', row, label)
        if (!pupil || this.memberships.has(`${pupil.ref}:${group.ref}`)) continue
        const shown = `${shownName(pupil)}, ${group.name}`
        if (draft.state.relatives.has(pupil.ref)) {
          const reason = 'OWN_FAMILY'
          draft.add({ subject: 'membership', action: 'note', reason, row, label: shown })
          continue
        }
        this.memberships.add(`${pupil.ref}:${group.ref}`)
        draft.add({
          subject: 'membership',
          action: 'add',
          row,
          label: shown,
          values: { pupilRef: pupil.ref, groupRef: group.ref },
        })
      }
    }
  }

  labelOf(row: ImportRow) {
    return nameOf(this.identityOf(row))
  }

  /**
   * Level where a pupil goes as far as the school knows
   */
  nameOf(ref: Ref) {
    const person = this.people.get(ref)
    return person ? shownName(person) : null
  }

  levelOf(ref: Ref) {
    return this.draft.state.nextLevels.get(ref)
  }

  /**
   * Puts a pupil in a group, once.
   */
  join(pupil: KnownPerson, group: Place, row: ImportRow) {
    if (this.memberships.has(`${pupil.ref}:${group.ref}`)) return
    this.memberships.add(`${pupil.ref}:${group.ref}`)
    const values = { pupilRef: pupil.ref, groupRef: group.ref }
    const label = `${shownName(pupil)}, ${group.name}`
    this.draft.add({ subject: 'membership', action: 'add', row, label, values })
  }

  /**
   * Finds the pupil of a line that describes them, or creates them in the group that is opened for
   * those who have no class. Null once the line says why it cannot.
   */
  findOrAdd(subject: ItemSubject, row: ImportRow, openGroup: () => Place): KnownPerson | null {
    const { draft } = this
    const who = this.identityOf(row)
    const label = nameOf(who)
    const refuse = (reason: string, value?: string) => {
      draft.refuse(subject, row, label, reason, value)
      return null
    }
    const problem = this.checkPerson(row)
    if (problem) return refuse(...problem)
    if (!who.birthDate) return refuse('BIRTH_DATE_UNREADABLE', row.values.birthDate ?? '')
    const waiting = this.pupilKeys(who)
      .map((key) => this.waitingPupils.get(key))
      .find(Boolean)
    if (waiting) {
      draft.add({ subject, action: 'held', reason: waiting, row, label })
      return null
    }

    const found = this.resolve('pupil', row, who, this.people.findPupil(who))
    if (found === 'doubt' || found === 'skipped') {
      const reason = found === 'doubt' ? 'PUPIL_IN_DOUBT' : 'PUPIL_SKIPPED'
      draft.add({ subject, action: 'held', reason, row, label })
      return null
    }
    if (found !== 'new' && isAnyPupil(found)) {
      if (!found.isPupil) this.join(found, openGroup(), row)
      found.isPupil = true
      return found
    }
    if (found !== 'new') return refuse('STAFF_PERSON')
    if (who.nationalNumber && this.people.national(who.nationalNumber))
      return refuse('NATIONAL_NUMBER_TAKEN', who.nationalNumber)
    const group = openGroup()
    if (group.isClosed) return refuse('GROUP_CLOSED', group.name)
    this.addPupil(row, who, { inClass: undefined, groups: [group] })
    return this.people.get(newPersonRef('pupil', row))!
  }

  /**
   * Finds the pupil that a line refers to, or tells why it cannot.
   */
  private findPupilOf(subject: ItemSubject, row: ImportRow, label: string): KnownPerson | null {
    const { draft } = this
    const { pupilOrigin = '', pupilLastName = '', pupilFirstName = '' } = row.values
    const { pupilBirthDate = '' } = row.values
    const birthDate = readBirthDate(pupilBirthDate, draft.state.day)
    const who = {
      lastName: pupilLastName,
      firstName: pupilFirstName,
      birthDate,
      number: pupilOrigin,
    }
    const reason = this.pupilKeys(who)
      .map((key) => this.waitingPupils.get(key))
      .find(Boolean)
    if (reason) {
      draft.add({ subject, action: 'held', reason, row, label })
      return null
    }
    const numbered = pupilOrigin ? this.people.numbered('pupil', pupilOrigin) : undefined
    if (numbered && isAnyPupil(numbered)) {
      if (!this.people.contradicts(numbered, who)) return numbered
      draft.refuse(subject, row, label, 'PUPIL_MISMATCH', pupilOrigin)
      return null
    }
    const found = birthDate
      ? this.people
          .named(pupilFirstName, pupilLastName)
          .filter((person) => person.birthDate === birthDate && isAnyPupil(person))
      : []
    if (found.length === 1) return found[0]
    const value = [pupilOrigin, pupilFirstName, pupilLastName, pupilBirthDate]
    const code = found.length > 1 ? 'PUPIL_AMBIGUOUS' : 'PUPIL_UNKNOWN'
    draft.refuse(subject, row, label, code, value.filter(Boolean).join(' '))
    return null
  }

  private pupilKeys(who: Pick<Identity, 'firstName' | 'lastName' | 'birthDate' | 'number'>) {
    const { firstName, lastName, birthDate, number } = who
    return [
      ...(number ? [`number ${number}`] : []),
      ...(birthDate ? [`${plain(firstName)}|${plain(lastName)}|${birthDate}`] : []),
    ]
  }

  /**
   * Applies the answer of the school to a doubt. An answer that is no longer one
   * of the choices does not count.
   */
  private resolve(role: PersonRole, row: ImportRow, who: Identity, match: Match): Resolved {
    if (match.kind === 'known') return match.person
    if (match.kind === 'new') return 'new'

    const key = `doubt:${role}:${row.fileId}:${row.line}`
    const choice = this.draft.decisionOn(key)
    const chosen = match.candidates.find(({ ref }) => ref === choice)
    const isDecided = chosen !== undefined || choice === 'new' || choice === 'skip'
    if (!isDecided && role === 'pupil')
      for (const { ref } of match.candidates) this.seenPupils.add(ref)
    this.draft.add({
      key,
      subject: role,
      action: 'doubt',
      reason: match.reason,
      row,
      label: nameOf(who),
      values: {
        birthDate: who.birthDate,
        className: row.values.className ?? null,
        candidates: match.candidates.map(describeCandidate),
        choice: isDecided ? choice : null,
      },
    })
    if (chosen) return chosen
    if (!isDecided) return 'doubt'
    return choice === 'new' ? 'new' : 'skipped'
  }

  /**
   * Only once the line is accepted: a number is enough to find somebody the next
   * time.
   */
  private rememberNumber(role: PersonRole, person: KnownPerson, { number }: Identity) {
    if (number && person.numbers[role] !== number) {
      this.people.claimNumber(role, number, person)
      this.draft.memory.numbers.push({ ref: person.ref, role, number })
    }
  }

  private addPerson(role: PersonRole, row: ImportRow, who: Identity): KnownPerson {
    const values = this.valuesOf(row, who)
    const ref = newPersonRef(role, row)
    const person: KnownPerson = {
      ...values,
      ref,
      lastName: who.lastName,
      firstName: who.firstName,
      isContactConfidential: false,
      isPupil: role === 'pupil',
      wasPupil: role === 'pupil',
      isGuardian: role === 'guardian',
      isTeacher: role === 'teacher',
      numbers: who.number ? { [role]: who.number } : {},
      isNamedTeacher: false,
    }
    this.people.add(person)
    this.draft.remember(ref, plainValues(values))
    if (who.number) this.draft.memory.numbers.push({ ref, role, number: who.number })
    return person
  }

  /**
   * The changes of a record, without those that only a colleague can make, and
   * without a word about hidden contact details.
   */
  private compareRecord(role: 'pupil' | 'guardian', row: ImportRow, person: KnownPerson) {
    const { draft } = this
    const target = { subject: role, ref: person.ref, label: shownName(person), row } as const
    const fields = this.differences(row, person)
    if (draft.state.relatives.has(person.ref)) {
      if (this.isTold(fields)) draft.add({ ...target, action: 'note', reason: 'OWN_FAMILY' })
      return []
    }
    const isContact = ({ field }: { field: string }) =>
      (CONTACT as readonly string[]).includes(field)
    if (!person.isContactConfidential) return draft.compare(target, fields)
    if (this.isTold(fields.filter(isContact))) {
      draft.add({ ...target, action: 'note', reason: 'CONFIDENTIAL' })
    }
    return draft.compare(
      target,
      fields.filter((one) => !isContact(one))
    )
  }

  private differences(row: ImportRow, person: KnownPerson) {
    const values = this.valuesOf(row, this.identityOf(row))
    return FIELDS.filter((field) => !OF_PUPILS.includes(field) || person.wasPupil).map((field) => ({
      field,
      file: values[field],
      school: person[field],
      plainFile: plainValue(field, values[field]),
      plainSchool: plainValue(field, person[field]),
    }))
  }

  private identityOf({ values }: ImportRow): Identity {
    const { lastName = '', firstName = '', birthDate = '', origin = '' } = values
    return {
      lastName: lastName.trim(),
      firstName: firstName.trim(),
      birthDate: readBirthDate(birthDate, this.draft.state.day),
      number: origin.trim(),
      nationalNumber: readNationalNumber(values.nationalNumber ?? ''),
      staffNumber: readStaffNumber(values.staffNumber ?? ''),
      email: values.email ?? '',
      phone: values.phone ?? '',
    }
  }

  private valuesOf({ values }: ImportRow, who: Identity): PersonValues {
    return {
      lastName: who.lastName,
      firstName: who.firstName,
      usageName: values.usageName || null,
      birthDate: who.birthDate,
      contactEmail: values.email || null,
      phone: values.phone || null,
      postalAddress: values.address || null,
      nationalNumber: who.nationalNumber,
      birthPlace: values.birthPlace || null,
      staffNumber: who.staffNumber,
    }
  }

  private checkPerson({ values, isBroken }: ImportRow): [string, string?] | null {
    const { lastName = '', firstName = '', usageName = '', email = '', phone = '' } = values
    const { address = '', origin = '' } = values
    const { nationalNumber = '', birthPlace = '', staffNumber = '' } = values
    if (isBroken) return ['LINE_BROKEN']
    if (!plain(lastName) || !plain(firstName)) return ['NAME_MISSING']
    if (![lastName, firstName].every((name) => isWritable(name, 100))) return ['NAME_WRONG']
    if (usageName && !isWritable(usageName, 100)) return ['NAME_WRONG', usageName]
    if (email && (email.length > 254 || !EMAIL.test(email))) return ['EMAIL_WRONG', email]
    if (phone && (!isWritable(phone, 30) || !/\d/.test(phone))) return ['PHONE_WRONG', phone]
    const lines = address.replaceAll(/[\r\n]/g, '')
    if (address && (address.length > 500 || !isWritable(lines, 500))) return ['ADDRESS_WRONG']
    if (nationalNumber && !readNationalNumber(nationalNumber)) {
      return ['NATIONAL_NUMBER_WRONG', nationalNumber]
    }
    if (birthPlace && !isWritable(birthPlace, 100)) return ['BIRTH_PLACE_WRONG']
    if (staffNumber && !readStaffNumber(staffNumber)) return ['STAFF_NUMBER_WRONG']
    if (origin && (!isWritable(origin, 50) || hasStaffNumber(origin))) {
      return ['NUMBER_WRONG', origin]
    }
    return null
  }

  private readPlaces({ values }: ImportRow): Places | { reason: string; value: string } {
    const { className = '', groupNames = '' } = values
    const inClass = className ? this.structure.findPlace('class', className) : undefined
    if (className && !inClass) return { reason: 'CLASS_UNKNOWN', value: className }
    const groups: Place[] = []
    for (const name of readList(groupNames)) {
      const group = this.structure.findPlace('group', name)
      if (!group) return { reason: 'GROUP_UNKNOWN', value: name }
      groups.push(group)
    }
    const closed = [...(inClass ? [inClass] : []), ...groups].find(({ isClosed }) => isClosed)
    return closed ? { reason: 'GROUP_CLOSED', value: closed.name } : { inClass, groups }
  }

  /**
   * A class only counts during its year.
   */
  private get classField() {
    return `class ${this.draft.state.yearId}`
  }
}

interface Places {
  inClass: Place | undefined
  groups: Place[]
}
