import { createHash } from 'node:crypto'
import type { GroupKind } from '#models/group'
import type { GuardianAccess } from '#models/guardianship'
import type { StaffRoleName } from '#models/staff_role'
import { FIRST_NAMES, LAST_NAMES } from '#services/demo_school/names'
import {
  buildDemoStructure,
  type DemoStructure,
  SUBJECT_NAMES,
} from '#services/demo_school/structure'
import { buildDemoTimetable, type DemoTimetable } from '#services/demo_school/timetable'

interface Period {
  startsOn: string
  endsOn: string | null
}

export interface DemoPerson {
  id: string
  firstName: string
  lastName: string
  birthDate: string | null
  contactEmail: string | null
  phone: string | null
  postalAddress: string | null
  isContactConfidential: boolean
}

export interface DemoGroup {
  id: string
  schoolYearId: string
  kind: GroupKind
  name: string
  levelId: string
}

export interface DemoSchool {
  schoolYear: { id: string; name: string; startsOn: string; endsOn: string }
  levels: { id: string; name: string; position: number }[]
  structure: DemoStructure
  groups: DemoGroup[]
  people: DemoPerson[]
  enrolments: ({ id: string; pupilId: string; groupId: string; kind: GroupKind } & Period)[]
  courses: { id: string; schoolYearId: string; subjectId: string; weeklyMinutes: number }[]
  courseGroups: { courseId: string; groupId: string }[]
  teachings: ({ id: string; teacherId: string; courseId: string } & Period)[]
  headTeachers: ({ id: string; teacherId: string; groupId: string } & Period)[]
  guardianships: ({
    id: string
    pupilId: string
    guardianId: string
    access: GuardianAccess
  } & Period)[]
  staffRoles: ({ id: string; personId: string; role: StaffRoleName } & Period)[]
  staffRoleLevels: { staffRoleId: string; levelId: string }[]
  timetable: DemoTimetable
  /**
   * People worth trying, by the reason why
   */
  notable: { label: string; personId: string }[]
}

const LEVELS = [
  { name: 'Seconde', prefix: '2de', classes: 7, age: 15 },
  { name: 'Première', prefix: '1re', classes: 7, age: 16 },
  { name: 'Terminale', prefix: 'Tle', classes: 6, age: 17 },
]
const PUPILS_PER_CLASS = 30
const PUPILS = 600
const REPEATING_PUPILS = 10
const TEACHERS_PER_SUBJECT = 5
const GROUPS_PER_LEVEL = 4

/**
 * Gives the same identifier to the same row, at each creation.
 */
function idOf(kind: string, key: number | string) {
  const hash = createHash('sha256').update(`gadia-demo:${kind}:${key}`).digest('hex')
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    `8${hash.slice(13, 16)}`,
    `a${hash.slice(17, 20)}`,
    hash.slice(20, 32),
  ].join('-')
}

/**
 * Picks one item, always the same one for a key.
 */
function pick<Item>(items: Item[], key: string): Item {
  const hash = createHash('sha256').update(key).digest()
  return items[hash.readUInt32BE() % items.length]
}

const pad = (value: number, length = 2) => String(value).padStart(length, '0')

/**
 * The year goes from September to August: the school always has a current one.
 */
function yearOf(day: string) {
  const [year, month] = day.split('-').map(Number)
  const first = month >= 9 ? year : year - 1
  return { first, last: first + 1 }
}

/**
 * Tells whether a pupil repeats the last year: two in each of its first
 * classes. They are of age as soon as the year starts.
 */
function repeats(classIndex: number, seat: number) {
  const firstOfLastLevel = LEVELS.slice(0, -1).reduce((sum, { classes }) => sum + classes, 0)
  const rank = (classIndex - firstOfLastLevel) * 2 + seat
  return classIndex >= firstOfLastLevel && seat < 2 && rank < REPEATING_PUPILS
}

/**
 * Describes a school of 600 pupils, always the same one for a school year. It
 * contains the family used as a reference for the rights: Mrs Martin teaches
 * in 2de B, where her daughter Léa is, and her son Paul is in 1re A.
 */
export function buildDemoSchool(day: string): DemoSchool {
  const { first, last } = yearOf(day)
  const wholeYear = { startsOn: `${first}-09-01`, endsOn: `${last}-08-31` }
  const always = { startsOn: `${first}-09-01`, endsOn: null }
  const schoolYear = { id: idOf('year', first), name: `${first}-${last}`, ...wholeYear }
  const levels = LEVELS.map(({ name }, index) => ({
    id: idOf('level', index),
    name,
    position: index + 1,
  }))
  const levelIds = levels.map(({ id }) => id)
  const school: Omit<DemoSchool, 'timetable'> = {
    schoolYear,
    levels,
    structure: buildDemoStructure({ id: schoolYear.id, first, last }, levelIds, idOf),
    groups: [],
    people: [],
    enrolments: [],
    courses: [],
    courseGroups: [],
    teachings: [],
    headTeachers: [],
    guardianships: [],
    staffRoles: [],
    staffRoleLevels: [],
    notable: [],
  }

  const addPerson = (key: string, details: Partial<DemoPerson> = {}) => {
    const person: DemoPerson = {
      id: idOf('person', key),
      firstName: pick(FIRST_NAMES, `first:${key}`),
      lastName: pick(LAST_NAMES, `last:${key}`),
      birthDate: null,
      contactEmail: null,
      phone: null,
      postalAddress: null,
      isContactConfidential: false,
      ...details,
    }
    school.people.push(person)
    return person
  }

  const addContact = (key: string, index: number) => ({
    contactEmail: `${key}@example.test`,
    phone: `+33 6 39 98 ${pad(Math.floor(index / 100) % 100)} ${pad(index % 100)}`,
    postalAddress: `${(index % 90) + 1} rue des Exemples, 00000 Exempleville`,
  })

  const note = (label: string, personId: string) => school.notable.push({ label, personId })

  const addGroup = (kind: GroupKind, name: string, level: number) => {
    const group = {
      id: idOf(kind, `${first}:${name}`),
      schoolYearId: school.schoolYear.id,
      kind,
      name,
      levelId: school.levels[level].id,
    }
    school.groups.push(group)
    return group
  }

  const classes = LEVELS.flatMap(({ prefix, classes: count }, level) =>
    Array.from({ length: count }, (_, index) => ({
      ...addGroup('class', `${prefix} ${String.fromCharCode(65 + index)}`, level),
      level,
    }))
  )
  const mixedGroups = LEVELS.map(({ prefix }, level) =>
    Array.from({ length: GROUPS_PER_LEVEL }, (_, index) =>
      addGroup('group', `Espagnol ${prefix} ${index + 1}`, level)
    )
  )
  const paulClass = classes.findIndex(({ name }) => name === '1re A')
  const leaClass = classes.findIndex(({ name }) => name === '2de B')

  const subjectIds = new Map(school.structure.subjects.map(({ id, name }) => [name, id]))
  const weeklyMinutes = 180
  const teach = (teacherId: string, groupId: string, subject: string, period: Period) => {
    const courseId = idOf('course', `${groupId}:${subject}`)
    if (!school.courses.some(({ id }) => id === courseId)) {
      const subjectId = subjectIds.get(subject)!
      school.courses.push({ id: courseId, schoolYearId: schoolYear.id, subjectId, weeklyMinutes })
      school.courseGroups.push({ courseId, groupId })
    }
    const key = `${teacherId}:${groupId}:${subject}:${period.startsOn}`
    school.teachings.push({ id: idOf('teaching', key), teacherId, courseId, ...period })
  }

  const teachers = SUBJECT_NAMES.map((subject, subjectIndex) =>
    Array.from({ length: TEACHERS_PER_SUBJECT }, (_, index) => {
      const isReference = subjectIndex === 0 && index === leaClass
      const names = isReference ? { firstName: 'Claire', lastName: 'Martin' } : {}
      const key = `teacher-${subjectIndex}-${index}`
      const teacher = addPerson(key, { ...addContact(key, school.people.length), ...names })
      classes
        .filter((_item, classIndex) => classIndex % TEACHERS_PER_SUBJECT === index)
        .forEach(({ id }) => teach(teacher.id, id, subject, wholeYear))
      return teacher
    })
  )
  classes.forEach(({ id: groupId }, index) => {
    const { id: teacherId } = teachers[index % teachers.length][index % TEACHERS_PER_SUBJECT]
    const id = idOf('head-teacher', groupId)
    school.headTeachers.push({ id, teacherId, groupId, ...wholeYear })
  })
  const martin = teachers[0][leaClass]
  mixedGroups.flat().forEach(({ id }, index) => {
    const spanish = teachers[SUBJECT_NAMES.indexOf('Espagnol')]
    teach(spanish[index % spanish.length].id, id, 'Espagnol', wholeYear)
  })

  const substitute = addPerson('substitute', addContact('substitute', school.people.length))
  teach(substitute.id, classes[leaClass].id, SUBJECT_NAMES[0], {
    startsOn: `${last}-03-03`,
    endsOn: `${last}-03-21`,
  })
  note('Teacher of 2de B, mother of Paul (1re A) and Léa (2de B)', martin.id)
  note('Substitute in 2de B from 3 to 21 March', substitute.id)

  const addStaff = (key: string, role: StaffRoleName, label: string, level?: number) => {
    const person = addPerson(key, addContact(key, school.people.length))
    const id = idOf('staff', key)
    school.staffRoles.push({ id, personId: person.id, role, ...always })
    if (level !== undefined) {
      school.staffRoleLevels.push({ staffRoleId: id, levelId: school.levels[level].id })
    }
    if (label) note(label, person.id)
  }
  addStaff('school-life-1', 'school_life', 'School life, whole school')
  addStaff('school-life-2', 'school_life', 'School life, Seconde only', 0)
  addStaff('school-life-3', 'school_life', '')
  addStaff('school-life-4', 'school_life', '')
  addStaff('management-1', 'management', 'Management')
  addStaff('management-2', 'management', '')
  addStaff('admin', 'admin', 'Administrator')
  addStaff('supervisor-1', 'supervisor', 'Supervisor')

  const seats = Array.from({ length: PUPILS_PER_CLASS }, (_, seat) =>
    classes.map((_item, index) => ({ classIndex: index, seat }))
  ).flat()
  const isReserved = ({ classIndex, seat }: { classIndex: number; seat: number }) =>
    seat === 0 && [paulClass, leaClass].includes(classIndex)
  const places = [
    { classIndex: paulClass, seat: 0 },
    { classIndex: leaClass, seat: 0 },
    ...seats.filter((place) => !isReserved(place)),
  ]

  const addPupil = (number: number, names: Partial<DemoPerson>) => {
    const { classIndex, seat } = places[number]
    const schoolClass = classes[classIndex]
    const { age } = LEVELS[schoolClass.level]
    const isRepeating = repeats(classIndex, seat)
    const birthYear = first - age - (isRepeating ? 1 : 0)
    const month = isRepeating ? (number % 8) + 1 : (number % 12) + 1
    const pupil = addPerson(`pupil-${number}`, {
      birthDate: `${birthYear}-${pad(month)}-${pad((number % 28) + 1)}`,
      ...names,
    })
    const enrol = (group: { id: string; kind: GroupKind }) =>
      school.enrolments.push({
        id: idOf('enrolment', `${pupil.id}:${group.id}`),
        pupilId: pupil.id,
        groupId: group.id,
        kind: group.kind,
        ...wholeYear,
      })
    enrol(schoolClass)
    if (seat % 2 === 0) enrol(mixedGroups[schoolClass.level][(seat / 2) % GROUPS_PER_LEVEL])
    return pupil
  }

  const addGuardian = (pupilIds: string[], guardianId: string, access: GuardianAccess) => {
    for (const pupilId of pupilIds) {
      const id = idOf('guardianship', `${pupilId}:${guardianId}`)
      school.guardianships.push({ id, pupilId, guardianId, access, ...always })
    }
  }

  let pupilCount = 0
  for (let family = 0; pupilCount < PUPILS; family++) {
    const lastName = family === 0 ? 'Martin' : pick(LAST_NAMES, `family:${family}`)
    const size = Math.min(family % 5 === 0 ? 2 : 1, PUPILS - pupilCount)
    const children = Array.from({ length: size }, (_, child) => {
      const firstNames = family === 0 ? ['Paul', 'Léa'] : []
      const isNamesake = family === 10 && child === 0
      const names = isNamesake
        ? { firstName: 'Paul', lastName: 'Martin' }
        : { lastName, ...(firstNames[child] && { firstName: firstNames[child] }) }
      return addPupil(pupilCount++, names)
    })
    const pupilIds = children.map(({ id }) => id)
    if (family === 0) children.forEach(({ id, firstName }) => note(`Pupil, ${firstName}`, id))

    if (family === 0) {
      addGuardian(pupilIds, martin.id, 'full')
    } else {
      const key = `guardian-${family}-1`
      const guardian = addPerson(key, { lastName, ...addContact(key, school.people.length) })
      addGuardian(pupilIds, guardian.id, 'full')
    }
    if (family % 6 === 5) continue

    const key = `guardian-${family}-2`
    const areSeparated = family % 3 === 1
    const second = addPerson(key, {
      ...(areSeparated ? {} : { lastName }),
      ...addContact(key, school.people.length),
      isContactConfidential: family === 4,
    })
    const access = ({ 1: 'follow', 2: 'none' } as const)[family] ?? 'full'
    addGuardian(pupilIds, second.id, access)
    if (family === 1) note('Guardian who only follows', second.id)
    if (family === 2) note('Guardian without access', second.id)
    if (family === 4) note('Guardian with a confidential address', second.id)
  }
  const mixed = new Set(mixedGroups.flat().map(({ id }) => id))
  const lessonCourses = school.courseGroups.map(({ courseId, groupId }) => ({
    id: courseId,
    isShared: mixed.has(groupId),
  }))
  const { closures } = school.structure
  return { ...school, timetable: buildDemoTimetable(schoolYear, closures, lessonCourses, idOf) }
}
