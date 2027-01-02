import type { GroupKind } from '#models/group'
import type { GuardianAccess } from '#models/guardianship'
import type { LessonWeeks } from '#models/lesson'
import type { Slot } from '#services/day_grid'
import type { ImportKind } from '#services/import/columns'

/**
 * A row of the school by its identifier, or one that the import will create, as
 * "new:" and a key.
 */
export type Ref = string

export interface ImportRow {
  fileId: string
  line: number
  values: Record<string, string>
  isBroken?: true
}

/**
 * The last two only come from the official files
 */
export type SheetKind = ImportKind | 'subjects' | 'headTeachers'
export type Sheets = Partial<Record<SheetKind, ImportRow[]>>

export type PersonRole = 'pupil' | 'guardian' | 'teacher'

export interface KnownPerson {
  ref: Ref
  lastName: string
  firstName: string
  usageName: string | null
  birthDate: string | null
  contactEmail: string | null
  phone: string | null
  postalAddress: string | null
  nationalNumber: string | null
  birthPlace: string | null
  staffNumber: string | null

  /**
   * Their own choice, or the one of a guardian of theirs
   */
  isContactConfidential: boolean

  /**
   * Enrolled now or later
   */
  isPupil: boolean
  wasPupil: boolean
  isGuardian: boolean
  isTeacher: boolean

  /**
   * Numbers of the former files, by role
   */
  numbers: Partial<Record<PersonRole, string>>

  /**
   * Was recognized as a teacher by name in a former import
   */
  isNamedTeacher: boolean
}

export interface KnownGroup {
  id: string
  kind: GroupKind
  name: string
  levelId: string | null
  isWaiting: boolean
}

/**
 * What a pupil takes for the year of the import, as the school knows it
 */
export interface KnownChoice {
  /**
   * Null when only the options are known
   */
  levelId: string | null
  subjectIds: string[]

  /**
   * Null as long as they are those of the former year
   */
  optionIds: string[] | null

  /**
   * Null as long as nobody noted it
   */
  trainingId: string | null
}

/**
 * Class of a pupil in the year before that of the import
 */
export interface FormerPlace {
  className: string
  since: string

  /**
   * Last day of that year
   */
  endsOn: string
}

interface Named {
  id: string
  name: string
}

/**
 * All that the preview compares the files with. Nothing else is read.
 */
export interface SchoolState {
  day: string
  yearId: string
  yearEndsOn: string
  authorId: string

  /**
   * The right to import was lent to the author
   */
  isLent: boolean

  /**
   * Only an administrator changes the links of whoever works at the school
   */
  isAdmin: boolean

  /**
   * The author and their family: a colleague takes care of them
   */
  relatives: ReadonlySet<string>

  /**
   * Classes and groups that a borrower could keep seeing after the loan
   */
  closedGroupIds: ReadonlySet<string>
  closedLevelIds: ReadonlySet<string>
  levels: Named[]
  trainings: (Named & { levelId: string; shortName: string | null; hasElectives: boolean })[]
  groups: KnownGroup[]
  subjects: (Named & {
    shortName: string
    code: string | null
    isElective: boolean
    wholeId: string | null
  })[]
  sites: Named[]
  roomTypes: Named[]
  rooms: (Named & { siteId: string; capacity: number | null; typeIds: string[] })[]
  courses: {
    id: string
    subjectId: string
    groupIds: string[]
    weeklyMinutes: number | null
    teacherIds: string[]
  }[]
  people: KnownPerson[]
  choices: ReadonlyMap<Ref, KnownChoice>

  /**
   * Level where each pupil would go without this import
   */
  nextLevels: ReadonlyMap<Ref, string>

  /**
   * Those who were in a class the year before, without the ones whose departure is known
   */
  formerPlaces: ReadonlyMap<Ref, FormerPlace>
  enrolments: { pupilId: string; groupId: string; kind: GroupKind; startsOn: string }[]
  guardianships: {
    pupilId: string
    guardianId: string
    access: GuardianAccess
    isEnded: boolean
  }[]

  /**
   * A subject and a teacher, such as "id id"
   */
  subjectTeachers: ReadonlySet<string>

  /**
   * A class and its head teacher, such as "id id"
   */
  headTeachers: ReadonlySet<string>

  /**
   * Digest of the last imported value, by row and field
   */
  imported: ReadonlyMap<string, string>

  /**
   * Hours of the days, which every lesson follows
   */
  slots: Slot[]

  /**
   * The year has weeks A and B
   */
  usesWeeks: boolean

  /**
   * The author can prepare a timetable
   */
  canBuild: boolean
}

export const ITEM_SUBJECTS = [
  'subject',
  'group',
  'pupil',
  'guardian',
  'link',
  'teacher',
  'membership',
  'choice',
  'course',
  'room',
  'head_teacher',
  'timetable',
  'lesson',
] as const
export type ItemSubject = (typeof ITEM_SUBJECTS)[number]

export interface Linked {
  ref: Ref
  name: string
}

export type FieldValue = string | number | string[] | null

export interface Change {
  field: string
  from: FieldValue
  to: FieldValue
  ref?: Ref
}

export interface ImportedPerson {
  lastName: string | null
  firstName: string | null
  usageName: string | null
  birthDate: string | null
  contactEmail: string | null
  phone: string | null
  postalAddress: string | null
  nationalNumber: string | null
  birthPlace: string | null

  /**
   * Secret: the preview only shows its end
   */
  staffNumber: string | null
}

export interface Candidate extends Linked {
  birthDate: string | null
  isPupil: boolean
  wasPupil: boolean
  isGuardian: boolean
  isTeacher: boolean
}

/**
 * What an item is about. Each sort of item only fills its own fields.
 */
export interface ItemValues {
  /**
   * What the file says, for an error or a line that waits
   */
  value?: string
  changes?: Change[]

  /**
   * What somebody has decided for a doubt, or the side that wins a conflict
   */
  choice?: string | null

  /**
   * A conflict: one change
   */
  field?: string
  from?: FieldValue
  to?: FieldValue
  ref?: Ref

  /**
   * A doubt: who it can be
   */
  candidates?: Candidate[]
  birthDate?: string | null
  className?: string | null
  person?: ImportedPerson
  classRef?: Ref | null
  groups?: Linked[]
  subjects?: Linked[]
  options?: Linked[]
  training?: Linked
  teachers?: Linked[]

  /**
   * Last day of somebody who is absent from the file, when the school chose one
   */
  until?: string | null

  /**
   * Their first day in the class
   */
  since?: string

  /**
   * Last day to suggest for somebody who does not come back the next year
   */
  lastDay?: string

  /**
   * Last day that the file gives to somebody who has left
   */
  leftOn?: string | null
  pupil?: string
  pupilRef?: Ref
  guardianRef?: Ref
  groupRef?: Ref
  subjectRef?: Ref
  proposed?: GuardianAccess | null
  access?: GuardianAccess | null
  isEnded?: boolean
  weeklyMinutes?: number | null
  name?: string
  code?: string | null
  kind?: GroupKind
  level?: string | null
  levelRef?: Ref | null

  /**
   * A group where the pupils of a level wait for a class
   */
  isWaiting?: boolean
  site?: string
  siteRef?: Ref
  capacity?: number | null
  typeIds?: string[]
  typeNames?: string[]

  /**
   * A doubt about a name of a timetable: what it can be
   */
  choices?: Linked[]

  /**
   * The answer "new" creates it
   */
  canCreate?: boolean
  courseRef?: Ref
  rooms?: Linked[]
  weekday?: number
  startMinute?: number
  endMinute?: number
  slotCount?: number
  countedMinutes?: number
  weeks?: LessonWeeks

  /**
   * Its teachers are not all those of the course
   */
  hasOwnTeachers?: boolean
}

/**
 * - add, change: written when the import is applied
 * - conflict: changed in the school and in the file; the school wins by default
 * - doubt: somebody has to tell who it is, or nothing can be applied. It stays
 *   with their choice, which can change until then.
 * - held: waits for the pupil of another line
 * - absent: enrolled, but missing from the file; stays by default
 * - note: left as it is on purpose
 * - error: a line left aside
 */
export const ITEM_ACTIONS = [
  'add',
  'change',
  'conflict',
  'doubt',
  'held',
  'absent',
  'note',
  'error',
] as const
export type ItemAction = (typeof ITEM_ACTIONS)[number]

export interface PlanItem {
  /**
   * Stays the same from one preview to the next: decisions are kept with it
   */
  key: string
  subject: ItemSubject
  action: ItemAction

  /**
   * Code that the screen turns into a sentence
   */
  reason: string | null
  fileId: string | null
  line: number | null
  ref: Ref | null
  label: string
  values: ItemValues
}

/**
 * What to remember once it is applied, to recognize it next time
 */
export interface Memory {
  values: { ref: Ref; field: string; digest: string }[]
  numbers: { ref: Ref; role: PersonRole; number: string }[]
  teachers: Ref[]
}

export interface ImportPlan {
  items: PlanItem[]
  memory: Memory
}

/**
 * Answers of the school, by key of item: a person, "new" or "skip" for a doubt,
 * "file" or "school" for a conflict, an access for a link, "keep" or a day for
 * somebody who is absent.
 */
export type Decisions = ReadonlyMap<string, string>
