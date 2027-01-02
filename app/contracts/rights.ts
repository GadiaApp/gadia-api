import type { Role } from '#contracts/session'
import type { GuardianAccess } from '#models/guardianship'

/**
 * - pupil.identity: name, class and groups
 * - pupil.record: birth date and contact details
 * - pupil.guardians: who is responsible for a pupil, and how to reach them
 * - school.update: name and logo of the school
 * - sign_in.adjust: how each space is opened, and by which identity providers
 * - pupil.enrol: choose the class and the groups of a pupil
 * - placement.prepare: which pupils to keep apart or together in the classes of a year, and why
 * - form.manage: forms on paper that the pupils fill in, and their answers
 * - class.manage: classes, groups, courses and who teaches them
 * - structure.view: school years, levels, subjects and rooms
 * - structure.manage: change them
 * - import.run: create or change people and classes from files
 * - timetable.build: read and change the drafts of the timetable. It opens no pupil.
 * - timetable.view: published timetable of a class, a teacher or a room. It opens no pupil.
 * - pupil.timetable: published timetable of a pupil
 * - timetable.change: absences of teachers, outings, and lessons changed on a day
 * - absence.reason: why a teacher is away
 * - lesson.note: a word for the pupils, on a lesson that one gives
 * - lesson.room: say which room of the type that was planned, on a lesson that one gives
 * - lesson.take: accept or refuse a lesson that the school offers to several teachers
 * - room.book: see which rooms and equipment are free, and ask for one
 * - attendance.call: call the pupils of a lesson, and correct it on the same day
 * - attendance.correct: correct the past days, and read who changed what
 * - attendance.day: who is away on a day, and the lessons that nobody has called
 * - attendance.class: absences of a class, for its head teachers
 * - attendance.handle: say why pupils were away, and accept or refuse it
 * - absence.follow: absences of one's children, or one's own
 * - absence.justify: announce and explain the absences of a child
 * - attendance.study: call the pupils without a lesson, and tell who can go out
 * - attendance.settings: reasons of the absences and of the incidents, and when a family reads
 *   what is new
 * - record.write: report an incident, give a punishment and write in the notebook of a pupil
 * - record.handle: read and handle all that, and prepare the sanctions
 * - record.class: punishments, sanctions and notebook of a class, for its head teachers
 * - record.follow: what the school tells a family of its children, or a pupil of themselves
 * - record.sign: tell that one has read it
 * - sanction.pronounce: decide the sanctions
 * - detention.watch: who has a detention on a day, and whether they came
 * - support.manage: what the school adapts for a pupil, and in which frame
 * - support.apply: what to adapt for the pupils that one teaches, without the frame
 * - photo.view: photos of the pupils that one sees, and of the staff
 * - photo.change: put or remove the photo of a pupil, and say that a family refuses it
 * - photo.import: photos of many people at once, and those of the staff
 * - photo.allow: say whether the school can use the photo of a child
 * - display.manage: link the information displays, and choose what they show
 * - display.write: messages of the displays, urgent ones too
 * - alert.start: show a security alert or a drill
 * - alert.end: end it
 * - alert.manage: texts and displays of the alerts
 */
export const ACTIONS = [
  'pupil.identity',
  'pupil.record',
  'pupil.guardians',
  'person.update',
  'family_account.manage',
  'staff.manage',
  'log.read',
  'school.update',
  'rights.adjust',
  'sign_in.adjust',
  'pupil.enrol',
  'placement.prepare',
  'form.manage',
  'class.manage',
  'structure.view',
  'structure.manage',
  'import.run',
  'timetable.build',
  'timetable.view',
  'pupil.timetable',
  'timetable.change',
  'lesson.note',
  'lesson.room',
  'lesson.take',
  'room.book',
  'absence.reason',
  'attendance.call',
  'attendance.correct',
  'attendance.day',
  'attendance.class',
  'attendance.handle',
  'attendance.study',
  'attendance.settings',
  'absence.follow',
  'absence.justify',
  'record.write',
  'record.handle',
  'record.class',
  'record.follow',
  'record.sign',
  'sanction.pronounce',
  'detention.watch',
  'support.manage',
  'support.apply',
  'photo.view',
  'photo.change',
  'photo.import',
  'photo.allow',
  'display.manage',
  'display.write',
  'alert.start',
  'alert.end',
  'alert.manage',
] as const

export type Action = (typeof ACTIONS)[number]

/**
 * Which pupils an action applies to. Without levels, the whole school.
 */
export type Scope =
  | { kind: 'self' }
  | { kind: 'children'; access: GuardianAccess[] }
  | { kind: 'taught' }
  | { kind: 'headed' }
  | { kind: 'school'; levelIds: string[] | null }

export interface Grant {
  action: Action
  scope: Scope

  /**
   * Role that gives the right: the one of the lender, when the right is lent
   */
  role: Role

  /**
   * Person whose links count: the lender, when the right is lent
   */
  personId: string
  lentBy: string | null
}

export interface HeldRole {
  role: Role
  levelIds: string[] | null
}

/**
 * Rights that the school can give or remove. The code decides the others.
 */
export const ADJUSTABLE = ['teacher.pupil.guardians', 'head_teacher.photo.change'] as const
export type RightSetting = (typeof ADJUSTABLE)[number]

export const isAdjustable = (key: string): key is RightSetting =>
  (ADJUSTABLE as readonly string[]).includes(key)

const RIGHTS: Record<Role, readonly Action[]> = {
  pupil: ['pupil.identity', 'pupil.record', 'pupil.timetable', 'absence.follow', 'record.follow'],
  guardian: [
    'pupil.identity',
    'pupil.record',
    'pupil.timetable',
    'absence.follow',
    'record.follow',
  ],
  teacher: [
    'pupil.identity',
    'structure.view',
    'timetable.view',
    'pupil.timetable',
    'lesson.note',
    'lesson.room',
    'lesson.take',
    'room.book',
    'attendance.call',
    'record.write',
    'support.apply',
    'photo.view',
  ],
  supervisor: [
    'pupil.identity',
    'pupil.guardians',
    'structure.view',
    'timetable.view',
    'pupil.timetable',
    'lesson.take',
    'attendance.day',
    'attendance.study',
    'record.write',
    'detention.watch',
    'photo.view',
  ],
  school_life: [
    'pupil.identity',
    'pupil.record',
    'pupil.guardians',
    'person.update',
    'family_account.manage',
    'pupil.enrol',
    'placement.prepare',
    'form.manage',
    'structure.view',
    'timetable.view',
    'pupil.timetable',
    'timetable.change',
    'lesson.take',
    'room.book',
    'attendance.call',
    'attendance.correct',
    'attendance.day',
    'attendance.handle',
    'attendance.study',
    'record.write',
    'record.handle',
    'detention.watch',
    'support.manage',
    'photo.view',
    'photo.change',
    'display.write',
    'alert.start',
  ],
  management: [
    'pupil.identity',
    'pupil.record',
    'pupil.guardians',
    'person.update',
    'family_account.manage',
    'log.read',
    'school.update',
    'pupil.enrol',
    'placement.prepare',
    'form.manage',
    'class.manage',
    'structure.view',
    'structure.manage',
    'import.run',
    'timetable.build',
    'timetable.view',
    'pupil.timetable',
    'timetable.change',
    'lesson.take',
    'room.book',
    'absence.reason',
    'attendance.call',
    'attendance.correct',
    'attendance.day',
    'attendance.handle',
    'attendance.study',
    'attendance.settings',
    'record.write',
    'record.handle',
    'sanction.pronounce',
    'detention.watch',
    'support.manage',
    'photo.view',
    'photo.change',
    'photo.import',
    'display.manage',
    'display.write',
    'alert.start',
    'alert.end',
    'alert.manage',
  ],
  admin: [
    'pupil.identity',
    'family_account.manage',
    'staff.manage',
    'log.read',
    'school.update',
    'rights.adjust',
    'sign_in.adjust',
    'structure.view',
    'structure.manage',
    'timetable.view',
    'display.manage',
    'alert.manage',
  ],
}

/**
 * Roles held for work: only their rights can be lent.
 */
export const isWorkRole = (role: Role) => role !== 'pupil' && role !== 'guardian'
export const isWork = ({ role }: HeldRole) => isWorkRole(role)

/**
 * Tells whether a right on the guardians also shows a hidden address, and who
 * lost their access or will. A supervisor covers the whole school without it.
 */
export const seesProtected = ({ role }: Grant) => role === 'school_life' || role === 'management'

/**
 * Rights that decide on those of other people stay with their holder, and so
 * does what can tell about somebody's health, and what concerns the safety of
 * everybody. All the staff already has the last two.
 */
const NEVER_LENT: Action[] = [
  'staff.manage',
  'rights.adjust',
  'sign_in.adjust',
  'placement.prepare',
  'absence.reason',
  'attendance.class',
  'attendance.handle',
  'record.handle',
  'record.class',
  'sanction.pronounce',
  'support.manage',
  'support.apply',
  'photo.view',
  'photo.change',
  'photo.import',
  'alert.start',
  'alert.end',
  'alert.manage',
  'structure.view',
  'timetable.view',
  'lesson.take',
]

export const isLendable = (action: Action) => !NEVER_LENT.includes(action)

/**
 * Reading a list of rooms tells nothing about anybody, and everybody at work
 * looks at the timetables several times a day: the log would only grow.
 */
export const isReadingLogged = (action: Action) =>
  action !== 'structure.view' && action !== 'timetable.view'

/**
 * A study period has pupils of all the levels
 */
const EVERYBODY: Scope = { kind: 'school', levelIds: null }

function scopeOf({ role, levelIds }: HeldRole): Scope {
  if (role === 'pupil') return { kind: 'self' }
  if (role === 'guardian') return { kind: 'children', access: ['full', 'follow'] }
  if (role === 'teacher') return { kind: 'taught' }
  return { kind: 'school', levelIds }
}

/**
 * Lists the rights that a person has through their own roles.
 */
export function grantsOf(personId: string, roles: HeldRole[], enabled: Set<RightSetting>): Grant[] {
  return roles.flatMap((held) => {
    const actions = [...RIGHTS[held.role]]
    if (held.role === 'teacher' && enabled.has('teacher.pupil.guardians')) {
      actions.push('pupil.guardians')
    }
    const scope = scopeOf(held)
    return actions.map((action) => ({
      action,
      scope: action === 'attendance.study' ? EVERYBODY : scope,
      ...{ role: held.role, personId, lentBy: null },
    }))
  })
}

/**
 * What the head teachers of a class can do. Unlike the others, it does not come with a role, but
 * with the class, and stops with it. The school decides whether they change the photos.
 */
export const headTeacherGrants = (personId: string, enabled = new Set<RightSetting>()): Grant[] =>
  [
    ...(['attendance.class', 'record.class'] as const),
    ...(enabled.has('head_teacher.photo.change') ? (['photo.change'] as const) : []),
  ].map((action) => ({
    action,
    scope: { kind: 'headed' },
    role: 'teacher',
    personId,
    lentBy: null,
  }))

/**
 * Only the guardians with a full access explain the absences, sign, and decide on the photo: those
 * who follow read.
 */
export const fullAccessGrants = (personId: string): Grant[] =>
  (['absence.justify', 'record.sign', 'photo.allow'] as const).map((action) => ({
    action,
    scope: { kind: 'children', access: ['full'] },
    role: 'guardian',
    personId,
    lentBy: null,
  }))
