import { planImport } from '#services/import/planner'
import type {
  Decisions,
  ImportRow,
  KnownPerson,
  PlanItem,
  SchoolState,
  Sheets,
} from '#services/import/plan_types'

export const person = (
  ref: string,
  firstName: string,
  lastName: string,
  more: Partial<KnownPerson> = {}
): KnownPerson => ({
  ref,
  firstName,
  lastName,
  usageName: null,
  birthDate: null,
  contactEmail: null,
  phone: null,
  postalAddress: null,
  nationalNumber: null,
  birthPlace: null,
  staffNumber: null,
  isContactConfidential: false,
  isPupil: false,
  wasPupil: false,
  isGuardian: false,
  isTeacher: false,
  numbers: {},
  isNamedTeacher: false,
  ...more,
})

export const pupil = (ref: string, firstName: string, lastName: string, birthDate: string) =>
  person(ref, firstName, lastName, { birthDate, isPupil: true, wasPupil: true })

export const knownSubject = (
  id: string,
  name: string,
  shortName: string,
  more: Partial<SchoolState['subjects'][number]> = {}
) => ({ id, name, shortName, code: null, isElective: false, wholeId: null, ...more })

/**
 * A small school: two classes, a group, a pupil with her mother, and a teacher
 */
export function schoolState(more: Partial<SchoolState> = {}): SchoolState {
  return {
    day: '2026-10-01',
    yearId: 'year',
    yearEndsOn: '2027-07-05',
    authorId: 'manager',
    isLent: false,
    isAdmin: false,
    relatives: new Set(['manager']),
    closedGroupIds: new Set(),
    closedLevelIds: new Set(),
    levels: [{ id: 'seconde', name: 'Seconde' }],
    trainings: [],
    groups: [
      { id: 'a', kind: 'class', name: '2de A', levelId: 'seconde', isWaiting: false },
      { id: 'b', kind: 'class', name: '2de B', levelId: 'seconde', isWaiting: false },
      { id: 'latin', kind: 'group', name: 'Latin', levelId: null, isWaiting: false },
    ],
    subjects: [knownSubject('english', 'Anglais', 'Ang')],
    sites: [{ id: 'site', name: 'Site principal' }],
    roomTypes: [{ id: 'classroom', name: 'Salle de cours' }],
    rooms: [{ id: 'b201', siteId: 'site', name: 'B201', capacity: null, typeIds: ['classroom'] }],
    courses: [],
    people: [
      pupil('lea', 'Léa', 'Martin', '2011-05-04'),
      person('claire', 'Claire', 'Martin', { isGuardian: true, phone: '01 99 00 11 22' }),
      person('helene', 'Hélène', 'Faure', { isTeacher: true }),
    ],
    enrolments: [{ pupilId: 'lea', groupId: 'a', kind: 'class', startsOn: '2026-09-01' }],
    choices: new Map(),
    nextLevels: new Map(),
    formerPlaces: new Map(),
    guardianships: [{ pupilId: 'lea', guardianId: 'claire', access: 'follow', isEnded: false }],
    subjectTeachers: new Set(),
    headTeachers: new Set(),
    imported: new Map(),
    slots: SLOTS,
    usesWeeks: true,
    canBuild: true,
    ...more,
  }
}

/**
 * Monday: three slots of 55 minutes which count for an hour, the last one after
 * a break that stops lessons
 */
const SLOTS = [480, 540, 610].map((startMinute) => ({
  weekday: 1,
  startMinute,
  endMinute: startMinute + 55,
  countedMinutes: 60,
  hasBreakAfter: startMinute === 540,
}))

const toRows = (rows: Record<string, string>[]): ImportRow[] =>
  rows.map((values, index) => ({ fileId: 'file', line: index + 2, values }))

export type Lines = Partial<Record<keyof Sheets, Record<string, string>[]>>

export function planLines(
  lines: Lines,
  state: SchoolState = schoolState(),
  decisions: Decisions = new Map()
) {
  const sheets = Object.fromEntries(
    Object.entries(lines).map(([kind, rows]) => [kind, toRows(rows)])
  )
  return planImport(sheets, state, decisions)
}

/**
 * The preview in a few words, to compare it at a glance
 */
export const summarize = (items: PlanItem[]) =>
  items.map(({ subject, action, reason, label }) =>
    [action, subject, label, reason].filter(Boolean).join(' ')
  )
