import type { PlanDraft } from '#services/import/plan_draft'
import type { PeopleIndex } from '#services/import/people_index'
import type { Change, ImportRow, KnownPerson, Ref } from '#services/import/plan_types'
import { findSharedLevel } from '#services/import/school_levels'
import { plain, readList, readMinutes } from '#services/import/values'
import type { GroupKind } from '#models/group'

export const LONGEST = { group: 50, subject: 100, code: 20, room: 50, teacher: 200 }
const MAX_CAPACITY = 10_000

export interface Place {
  ref: Ref
  kind: GroupKind
  name: string

  /**
   * Shows its pupils to the borrower, even after the loan
   */
  isClosed: boolean
}

export interface PlannedCourse {
  row: ImportRow
  subject: { ref: Ref; name: string }
  place: Place
  known?: { id: string; weeklyMinutes: number | null; teacherIds: string[] }

  /**
   * Of the row in the school, or of the one to create
   */
  ref: Ref
  minutes: number | null
  teachers: Map<Ref, string>
}

const KINDS = new Map<string, GroupKind>([
  ['classe', 'class'],
  ['class', 'class'],
  ['groupe', 'group'],
])

export const isWritable = (text: string, longest: number) =>
  text.length > 0 && text.length <= longest && !/\p{C}/u.test(text)

/**
 * Why a line is left aside, with the value that is wrong
 */
export type Refusal = [reason: string, value?: string]

export interface KnownRoom {
  ref: Ref
  name: string
  siteId: string
}

export const describePerson = ({ firstName, lastName, usageName }: KnownPerson) =>
  `${firstName} ${usageName || lastName}`

/**
 * What the files say of the classes, the courses and the rooms
 */
export class StructurePlanner {
  private places = new Map<string, Place>()
  private subjects = new Map<string, { ref: Ref; name: string }>()
  private planned = new Map<string, PlannedCourse>()

  /**
   * Those of the school, then those of the files
   */
  readonly rooms: KnownRoom[]

  /**
   * Those who teach something, in the school or in the files
   */
  readonly teaching = new Set<Ref>()

  constructor(private draft: PlanDraft) {
    const { groups, subjects, rooms } = draft.state
    this.rooms = rooms.map(({ id, name, siteId }) => ({ ref: id, name, siteId }))
    const { closedGroupIds, closedLevelIds, courses } = draft.state
    for (const { teacherIds } of courses) for (const id of teacherIds) this.teaching.add(id)
    for (const { id, kind, name, levelId } of groups) {
      const isClosed = closedGroupIds.has(id) || closedLevelIds.has(levelId ?? '')
      this.addPlace({ ref: id, kind, name, isClosed })
    }
    for (const { id, name, shortName, code } of subjects) {
      for (const word of [name, shortName, code ?? '']) this.addSubject(word, { ref: id, name })
    }
  }

  findPlace(kind: GroupKind, name: string) {
    return this.places.get(`${kind} ${plain(name)}`)
  }

  /**
   * Finds the group where the pupils of a level wait for a class, or plans it once.
   */
  openWaiting(row: ImportRow, { id, name: level }: { id: string; name: string }): Place {
    const { groups, closedLevelIds } = this.draft.state
    const waiting = groups.find((group) => group.isWaiting && group.levelId === id)
    const name = waiting?.name ?? `${level}, à répartir`.slice(0, LONGEST.group)
    const known = this.findPlace('group', name)
    if (known) return known
    const ref = `new:group:group:${plain(name)}`
    const place = { ref, kind: 'group' as const, name, isClosed: closedLevelIds.has(id) }
    this.addPlace(place)
    const values = { name, kind: place.kind, levelRef: id, level, isWaiting: true }
    this.draft.add({ subject: 'group', action: 'add', row, ref, label: name, values })
    return place
  }

  /**
   * Finds a subject, or plans it once.
   */
  findSubject(name: string, row: ImportRow, code: string | null = null) {
    const known = this.subjects.get(plain(name))
    if (known) return known
    const subject = { ref: `new:subject:${plain(name)}`, name: name.trim() }
    this.addSubject(name, subject)
    this.draft.add({
      subject: 'subject',
      action: 'add',
      row,
      ref: subject.ref,
      label: subject.name,
      values: { name: subject.name, ...(code && { code }) },
    })
    return subject
  }

  /**
   * Subjects with their national code, which finds them first. Several codes can
   * lead to the same one.
   */
  planSubjects(rows: ImportRow[]) {
    for (const row of rows) {
      const { name, code } = row.values
      if (this.subjects.has(plain(code))) {
        this.addSubject(name, this.subjects.get(plain(code))!)
      } else if (!this.isSubjectName(name) || !isWritable(code, LONGEST.code)) {
        this.draft.refuse('subject', row, name, 'NAME_WRONG')
      } else this.addSubject(code, this.findSubject(name, row, code))
    }
  }

  isSubjectName = (name: string) => isWritable(name, LONGEST.subject) && plain(name) !== ''

  planGroups(rows: ImportRow[]) {
    const { draft } = this
    const { levels, groups } = draft.state
    const seen = new Set<string>()
    for (const row of rows) {
      const { name = '', groupKind = '', level: levelName = '' } = row.values
      const { longName = '', training = '' } = row.values
      const refuse = (reason: string, value?: string) =>
        draft.refuse('group', row, name, reason, value)
      const kind = KINDS.get(plain(groupKind))
      const level = training
        ? findSharedLevel(training.split('\n'), levels)
        : levels.find((one) => plain(one.name) === plain(levelName))
      const key = `${kind} ${plain(name)}`

      if (row.isBroken) refuse('LINE_BROKEN')
      else if (!isWritable(name, LONGEST.group) || !plain(name)) refuse('NAME_MISSING')
      else if (!kind) refuse('GROUP_KIND_UNKNOWN', groupKind)
      else if (levelName && !level) refuse('LEVEL_UNKNOWN', levelName)
      else if (seen.has(key)) refuse('DUPLICATE')
      else {
        seen.add(key)
        const place = this.places.get(key) ?? this.findPlace(kind, longName)
        if (place) this.places.set(key, place)
        const known = groups.find((group) => group.id === place?.ref)
        if (training && !level && !known?.levelId) {
          const values = { value: training }
          const reason = 'LEVEL_NOT_FOUND'
          draft.add({ subject: 'group', action: 'note', reason, row, label: name, values })
        }
        if (known && draft.state.isLent && level && level.id !== known.levelId) {
          refuse('LEVEL_CLOSED', level.name)
          continue
        }
        if (known) {
          const former = levels.find(({ id }) => id === known.levelId)
          const target = { subject: 'group', ref: known.id, label: known.name, row } as const
          const changes = draft.compare(target, [
            {
              field: 'level',
              file: level?.name,
              school: former?.name ?? null,
              plainFile: level?.id ?? '',
              plainSchool: known.levelId ?? '',
              ref: level?.id,
            },
          ])
          if (changes.length > 0) draft.add({ ...target, action: 'change', values: { changes } })
          continue
        }
        const ref = `new:group:${kind}:${plain(name)}`
        const isClosed = draft.state.closedLevelIds.has(level?.id ?? '')
        this.addPlace({ ref, kind, name, isClosed })
        draft.remember(ref, { level: level?.id ?? '' })
        const values = { name, kind, levelRef: level?.id ?? null, level: level?.name ?? null }
        draft.add({ subject: 'group', action: 'add', row, ref, label: name, values })
      }
    }
  }

  planRooms(rows: ImportRow[]) {
    const { draft } = this
    const { sites, rooms, roomTypes } = draft.state
    const seen = new Set<string>()
    for (const row of rows) {
      const { name = '', site: siteName = '', types = '', capacity: typed = '' } = row.values
      const refuse = (reason: string, value?: string) =>
        draft.refuse('room', row, name, reason, value)
      const site = siteName
        ? sites.find((one) => plain(one.name) === plain(siteName))
        : sites.length === 1
          ? sites[0]
          : undefined
      const names = readList(types)
      const found = names.map((type) => roomTypes.find((one) => plain(one.name) === plain(type)))
      const unknown = names.find((_, index) => !found[index])
      const capacity = typed ? Number(typed) : null
      const isCapacity = capacity === null || (Number.isInteger(capacity) && capacity > 0)
      const key = `${site?.id} ${plain(name)}`

      if (row.isBroken) refuse('LINE_BROKEN')
      else if (!isWritable(name, LONGEST.room) || !plain(name)) refuse('NAME_MISSING')
      else if (!site) refuse(siteName ? 'SITE_UNKNOWN' : 'SITE_MISSING', siteName)
      else if (unknown) refuse('ROOM_TYPE_UNKNOWN', unknown)
      else if (!isCapacity || (capacity ?? 1) > MAX_CAPACITY) refuse('CAPACITY_UNREADABLE', typed)
      else if (seen.has(key)) refuse('DUPLICATE')
      else {
        seen.add(key)
        const chosen = found.flatMap((type) => type ?? [])
        const known = rooms.find((one) => one.siteId === site.id && plain(one.name) === plain(name))
        const typeIds = chosen.map(({ id }) => id).sort()
        const typeNames = chosen.map((type) => type.name)
        if (!known) {
          const ref = `new:room:${key}`
          draft.remember(ref, { capacity: String(capacity ?? ''), types: typeIds.join(' ') })
          this.rooms.push({ ref, name, siteId: site.id })
          const values = { name, siteRef: site.id, site: site.name, capacity, typeIds, typeNames }
          draft.add({ subject: 'room', action: 'add', row, ref, label: name, values })
          continue
        }
        const target = { subject: 'room', ref: known.id, label: known.name, row } as const
        const formerTypes = roomTypes.filter(({ id }) => known.typeIds.includes(id))
        const changes = draft.compare(target, [
          {
            field: 'capacity',
            file: capacity,
            school: known.capacity,
            plainFile: String(capacity ?? ''),
            plainSchool: String(known.capacity ?? ''),
          },
          {
            field: 'types',
            file: typeNames,
            school: formerTypes.map((type) => type.name),
            plainFile: typeIds.join(' '),
            plainSchool: [...known.typeIds].sort().join(' '),
          },
        ])
        const values = { changes, typeIds }
        if (changes.length > 0) draft.add({ ...target, action: 'change', values })
      }
    }
  }

  /**
   * Plans a room that the school has chosen to create from a lesson.
   */
  addRoom(row: ImportRow, name: string, site: { id: string; name: string }): KnownRoom {
    const ref = `new:room:${site.id} ${plain(name)}`
    const values = {
      name,
      siteRef: site.id,
      site: site.name,
      capacity: null,
      typeIds: [],
      typeNames: [],
    }
    this.draft.add({ subject: 'room', action: 'add', row, ref, label: name, values })
    const room = { ref, name, siteId: site.id }
    this.rooms.push(room)
    return room
  }

  /**
   * Several lines about the same subject and class are one course with several
   * teachers. Nobody is ever removed from a course.
   */
  planCourses(
    rows: ImportRow[],
    people: PeopleIndex,
    waitingTeachers: ReadonlyMap<string, string>
  ) {
    for (const row of rows) this.readCourse(row, people, waitingTeachers)
  }

  /**
   * Once the lessons are read too: they can bring a teacher or a course.
   */
  addCourses() {
    for (const course of this.planned.values()) this.addCourse(course)
  }

  /**
   * Finds what a line teaches to whom, for a course or a lesson.
   */
  findTaught({ values, isBroken }: ImportRow): { label: string; place?: Place; refusal?: Refusal } {
    const { subject = '', place: name = '', groupKind = '' } = values
    const kinds = groupKind
      ? [KINDS.get(plain(groupKind)) ?? 'class']
      : (['class', 'group'] as const)
    const places = kinds.flatMap((kind) => this.findPlace(kind, name) ?? [])
    const shownPlace = places.length === 1 ? places[0].name : name
    const label = [this.subjects.get(plain(subject))?.name ?? subject, shownPlace]
      .filter(Boolean)
      .join(', ')
    if (isBroken) return { label, refusal: ['LINE_BROKEN'] }
    if (!this.isSubjectName(subject)) return { label, refusal: ['SUBJECT_MISSING'] }
    if (places.length === 0) return { label, refusal: ['PLACE_UNKNOWN', name] }
    if (places.length > 1) return { label, refusal: ['PLACE_AMBIGUOUS', name] }
    return { label, place: places[0] }
  }

  /**
   * Tells why the author cannot give a course to this person, or null.
   */
  refuseTeacher(teacher: KnownPerson, typed: string): Refusal | null {
    const { isLent, authorId, courses, relatives } = this.draft.state
    const { ref, isGuardian, wasPupil } = teacher
    if (isLent && ref === authorId) return ['OWN_COURSE']
    if (ref !== authorId && relatives.has(ref)) return ['OWN_FAMILY']
    const isFamily = isGuardian || wasPupil
    const isTeaching = courses.some(({ teacherIds }) => teacherIds.includes(ref))
    return isLent && isFamily && !isTeaching ? ['TEACHER_REFUSED', typed] : null
  }

  /**
   * The course of a line, in the school or to create, or null when several could
   * be the right one.
   */
  joinCourse(row: ImportRow, place: Place, teachers: KnownPerson[]): PlannedCourse | null {
    const { courses } = this.draft.state
    const subject = this.findSubject(row.values.subject, row)
    const around = courses.filter(
      (one) => one.subjectId === subject.ref && one.groupIds.includes(place.ref)
    )
    const alone = around.filter(({ groupIds }) => groupIds.length === 1)
    const known = alone.length === 1 ? alone[0] : around[0]
    if (around.length > 1 && alone.length !== 1) return null

    const ref = known?.id ?? `new:course:${subject.ref}:${place.ref}`
    const course = this.planned.get(ref) ?? {
      row,
      subject,
      place,
      known,
      ref,
      minutes: null,
      teachers: new Map(),
    }
    for (const person of teachers) course.teachers.set(person.ref, describePerson(person))
    this.planned.set(ref, course)
    return course
  }

  private readCourse(
    row: ImportRow,
    people: PeopleIndex,
    waitingTeachers: ReadonlyMap<string, string>
  ) {
    const { draft } = this
    const { teacher = '', hours = '', teacherOrigin = '' } = row.values
    const { label, place, refusal } = this.findTaught(row)
    const refuse = (reason: string, value?: string) =>
      draft.refuse('course', row, label, reason, value)
    if (!place) return refuse(...refusal!)
    const minutes = hours ? readMinutes(hours) : null
    if (hours && minutes === null) return refuse('HOURS_UNREADABLE', hours)

    if (teacher.length > LONGEST.teacher) return refuse('TEACHER_UNKNOWN')
    const waiting = teacher && waitingTeachers.get(teacherOrigin || sortedWords(teacher))
    if (waiting) {
      const values = { value: teacher }
      return draft.add({ subject: 'course', action: 'held', reason: waiting, row, label, values })
    }

    const named = teacherOrigin
      ? [people.numbered('teacher', teacherOrigin) ?? []].flat()
      : people.written(teacher)
    const teachers = named.filter(({ isTeacher, isPupil }) => isTeacher && !isPupil)
    if (teacher && teachers.length === 0) return refuse('TEACHER_UNKNOWN', teacher)
    if (teachers.length > 1) return refuse('TEACHER_AMBIGUOUS', teacher)
    const [chosen] = teachers
    const refused = chosen && this.refuseTeacher(chosen, teacher)
    if (refused) return refuse(...refused)

    const course = this.joinCourse(row, place, teachers)
    if (!course) return refuse('COURSE_AMBIGUOUS')
    course.minutes ??= minutes
  }

  private addCourse({
    row,
    subject,
    place,
    known,
    ref: courseRef,
    minutes,
    teachers,
  }: PlannedCourse) {
    const { draft } = this
    for (const ref of teachers.keys()) this.teaching.add(ref)
    const label = `${subject.name}, ${place.name}`
    const listed = [...teachers].map(([ref, name]) => ({ ref, name }))
    if (!known) {
      draft.remember(courseRef, { weeklyMinutes: String(minutes ?? '') })
      const values = {
        subjectRef: subject.ref,
        groupRef: place.ref,
        weeklyMinutes: minutes,
        teachers: listed,
      }
      draft.add({ subject: 'course', action: 'add', row, ref: courseRef, label, values })
      return
    }
    const target = { subject: 'course', ref: courseRef, label, row } as const
    const changes: Change[] = draft.compare(target, [
      {
        field: 'weeklyMinutes',
        file: minutes,
        school: known.weeklyMinutes,
        plainFile: String(minutes ?? ''),
        plainSchool: String(known.weeklyMinutes ?? ''),
      },
    ])
    const added = listed.filter(({ ref }) => !known.teacherIds.includes(ref))
    if (changes.length === 0 && added.length === 0) return
    draft.add({ ...target, action: 'change', values: { changes, teachers: added } })
  }

  private addPlace(place: Place) {
    this.places.set(`${place.kind} ${plain(place.name)}`, place)
  }

  private addSubject(word: string, subject: { ref: Ref; name: string }) {
    const key = plain(word)
    if (key && !this.subjects.has(key)) this.subjects.set(key, subject)
  }
}

/**
 * The same text for "Faure Hélène" and "Hélène FAURE"
 */
export const sortedWords = (name: string) => plain(name).split(' ').sort().join(' ')
