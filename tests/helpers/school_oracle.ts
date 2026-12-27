import { randomUUID } from 'node:crypto'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { Action } from '#contracts/rights'
import Course from '#models/course'
import Enrolment from '#models/enrolment'
import Group, { type GroupKind } from '#models/group'
import Guardianship, { type GuardianAccess } from '#models/guardianship'
import Level from '#models/level'
import Person from '#models/person'
import SchoolYear from '#models/school_year'
import StaffRole, { type StaffRoleName } from '#models/staff_role'
import Subject from '#models/subject'
import Teaching from '#models/teaching'
import { bulkInsert } from '#services/bulk_insert'

interface Period {
  startsOn: string
  endsOn: string | null
}

type Random = () => number

const DAYS = ['2026-06-01', '2026-09-01', '2026-10-01', '2026-10-02', '2027-01-15', '2027-09-01']
export const DAY = '2026-10-01'

/**
 * Gives the same numbers for the same seed (mulberry32), to replay a failure.
 */
export function randomFrom(seed: number): Random {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Draws a small school, with links that start and stop around the day of the
 * test, in the current year and in the former one.
 */
export function drawSchool(random: Random) {
  const pick = <Item>(items: readonly Item[]) => items[Math.floor(random() * items.length)]
  const period = (): Period => {
    const startsOn = pick(DAYS)
    const endsOn = random() < 0.4 ? null : pick(DAYS.filter((day) => day >= startsOn))
    return { startsOn, endsOn }
  }
  const years = [
    { id: randomUUID(), name: 'former', startsOn: '2025-09-01', endsOn: '2026-08-31' },
    { id: randomUUID(), name: 'current', startsOn: '2026-09-01', endsOn: '2027-08-31' },
  ]
  const levels = [1, 2].map((position) => ({ id: randomUUID(), name: `L${position}`, position }))
  const people = Array.from({ length: 7 }, (_, index) => ({
    id: randomUUID(),
    firstName: `P${index}`,
    lastName: 'Test',
  }))
  const groups = years.flatMap(({ id: schoolYearId }) =>
    (['class', 'class', 'group'] as GroupKind[]).map((kind, index) => ({
      id: randomUUID(),
      schoolYearId,
      kind,
      name: `G${index}`,
      levelId: random() < 0.2 ? null : pick(levels).id,
    }))
  )
  const enrolments = people.flatMap(({ id: pupilId }) => {
    if (random() < 0.4) return []
    const chosen = [pick(groups.filter(({ kind }) => kind === 'class'))]
    if (random() < 0.5) chosen.push(pick(groups.filter(({ kind }) => kind === 'group')))
    return chosen.map(({ id: groupId, kind }) => ({
      id: randomUUID(),
      pupilId,
      groupId,
      kind,
      ...period(),
    }))
  })
  const subjects = [{ id: randomUUID(), name: 'Maths', shortName: 'Maths', colour: 1 }]
  const courses = groups.flatMap(({ id, schoolYearId }) => {
    const others = groups.filter((other) => other.schoolYearId === schoolYearId && other.id !== id)
    const groupIds = random() < 0.4 ? [id, pick(others).id] : [id]
    return [{ id: randomUUID(), schoolYearId, subjectId: subjects[0].id, groupIds }]
  })
  const teachings = people.flatMap(({ id: teacherId }) =>
    courses
      .filter(() => random() < 0.15)
      .map(({ id: courseId }) => ({ id: randomUUID(), teacherId, courseId, ...period() }))
  )
  const guardianships = people.flatMap(({ id: guardianId }) =>
    people
      .filter(({ id }) => id !== guardianId && random() < 0.12)
      .map(({ id: pupilId }) => ({
        id: randomUUID(),
        pupilId,
        guardianId,
        access: pick<GuardianAccess>(['full', 'follow', 'none']),
        ...period(),
      }))
  )
  const staffRoles = people
    .filter(() => random() < 0.25)
    .map(({ id: personId }) => ({
      id: randomUUID(),
      personId,
      role: pick<StaffRoleName>(['supervisor', 'school_life', 'management', 'admin']),
      levelIds: random() < 0.5 ? [pick(levels).id] : [],
      ...period(),
    }))
  return {
    years,
    levels,
    people,
    groups,
    enrolments,
    subjects,
    courses,
    teachings,
    guardianships,
    staffRoles,
  }
}

export type DrawnSchool = ReturnType<typeof drawSchool>

export async function saveSchool(school: DrawnSchool, trx: TransactionClientContract) {
  await bulkInsert(SchoolYear, school.years, trx)
  await bulkInsert(Level, school.levels, trx)
  await bulkInsert(Group, school.groups, trx)
  await bulkInsert(Person, school.people, trx)
  await bulkInsert(Enrolment, school.enrolments, trx)
  await bulkInsert(Subject, school.subjects, trx)
  await bulkInsert(
    Course,
    school.courses.map(({ groupIds, ...course }) => course),
    trx
  )
  await trx.table('course_groups').multiInsert(
    school.courses.flatMap(({ id, schoolYearId, groupIds }) =>
      groupIds.map((groupId) => ({
        course_id: id,
        group_id: groupId,
        school_year_id: schoolYearId,
      }))
    )
  )
  await bulkInsert(Teaching, school.teachings, trx)
  await bulkInsert(Guardianship, school.guardianships, trx)
  await bulkInsert(
    StaffRole,
    school.staffRoles.map(({ levelIds, ...role }) => role),
    trx
  )
  const limits = school.staffRoles.flatMap(({ id, levelIds }) =>
    levelIds.map((levelId) => ({ staff_role_id: id, level_id: levelId }))
  )
  if (limits.length > 0) await trx.table('staff_role_levels').multiInsert(limits)
}

const STAFF_ACTIONS: Record<StaffRoleName, Action[]> = {
  supervisor: ['pupil.identity', 'pupil.guardians', 'pupil.timetable'],
  school_life: [
    'pupil.identity',
    'pupil.record',
    'pupil.guardians',
    'person.update',
    'family_account.manage',
    'pupil.enrol',
    'pupil.timetable',
  ],
  management: [
    'pupil.identity',
    'pupil.record',
    'pupil.guardians',
    'person.update',
    'family_account.manage',
    'pupil.enrol',
    'pupil.timetable',
    'log.read',
  ],
  admin: ['pupil.identity', 'family_account.manage', 'staff.manage', 'log.read', 'rights.adjust'],
}

/**
 * Computes by hand, without the code of the application, which pupils an action
 * of a person applies to.
 */
export function expectedPupils(school: DrawnSchool, personId: string, action: Action): string[] {
  const isActive = ({ startsOn, endsOn }: Period) =>
    startsOn <= DAY && (endsOn === null || endsOn >= DAY)
  const groupOf = (id: string) => school.groups.find((group) => group.id === id)!
  const isCurrent = (groupId: string) => groupOf(groupId).schoolYearId === school.years[1].id
  const found = new Set<string>()
  const isForFamilies = ['pupil.identity', 'pupil.record', 'pupil.timetable'].includes(action)

  const isOfThisYear = (pupil: string) =>
    school.enrolments.some(({ pupilId, groupId }) => pupilId === pupil && isCurrent(groupId))
  const hasComeBefore = (pupil: string) =>
    school.enrolments.some(({ pupilId, startsOn }) => pupilId === pupil && startsOn <= DAY)

  if (isForFamilies && isOfThisYear(personId) && hasComeBefore(personId)) found.add(personId)
  for (const link of school.guardianships) {
    const counts = link.guardianId === personId && link.access !== 'none' && isActive(link)
    if (isForFamilies && counts && isOfThisYear(link.pupilId)) found.add(link.pupilId)
  }
  for (const teaching of school.teachings) {
    const counts = teaching.teacherId === personId && isActive(teaching)
    const { groupIds, schoolYearId } = school.courses.find(({ id }) => id === teaching.courseId)!
    const isThisYear = schoolYearId === school.years[1].id
    const isForTeachers = action === 'pupil.identity' || action === 'pupil.timetable'
    if (!isForTeachers || !counts || !isThisYear) continue
    for (const enrolment of school.enrolments) {
      if (groupIds.includes(enrolment.groupId) && isActive(enrolment)) {
        found.add(enrolment.pupilId)
      }
    }
  }
  for (const role of school.staffRoles) {
    if (role.personId !== personId || !isActive(role)) continue
    if (!STAFF_ACTIONS[role.role].includes(action)) continue
    for (const { pupilId, groupId, endsOn } of school.enrolments) {
      const { kind, levelId } = groupOf(groupId)
      const isLater = isCurrent(groupId) && (endsOn === null || endsOn >= DAY)
      const isInLevel = kind === 'class' && levelId !== null && role.levelIds.includes(levelId)
      if (role.levelIds.length === 0 || (isLater && isInLevel)) found.add(pupilId)
    }
  }
  return [...found].sort()
}
