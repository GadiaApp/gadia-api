import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Course from '#models/course'
import DaySlot from '#models/day_slot'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import Guardianship from '#models/guardianship'
import HeadTeacher from '#models/head_teacher'
import Level from '#models/level'
import Person from '#models/person'
import Room from '#models/room'
import PupilChoice from '#models/pupil_choice'
import PupilOption from '#models/pupil_option'
import PupilTraining from '#models/pupil_training'
import RoomType from '#models/room_type'
import SchoolYear from '#models/school_year'
import Site from '#models/site'
import Subject from '#models/subject'
import Teaching from '#models/teaching'
import Training from '#models/training'
import WeekKind from '#models/week_kind'
import FamilyService from '#services/family_service'
import type { ImportSource } from '#models/import'
import { readNextLevels } from '#services/next_levels'
import { activeOn } from '#services/calendar'
import { findFormerYear, withoutDeparture } from '#services/year_preparation'
import type {
  FormerPlace,
  KnownChoice,
  KnownPerson,
  PersonRole,
  SchoolState,
} from '#services/import/plan_types'
import { openStaffNumber } from '#services/staff_number'
import { isOnlyLent } from '#services/lasting_gain'
import type { Rights } from '#services/rights_service'

const ROLES: PersonRole[] = ['pupil', 'guardian', 'teacher']

const OFFICIAL_SYSTEMS: Record<PersonRole, string> = {
  pupil: 'siecle-pupil',
  guardian: 'siecle-guardian',
  teacher: 'sts-teacher',
}

/**
 * Where a number comes from: a pupil and a teacher can have the same one, and so
 * can two people in two pieces of software.
 */
export const systemOf = (role: PersonRole, source: ImportSource) =>
  source === 'official' ? OFFICIAL_SYSTEMS[role] : `csv-${role}`

/**
 * People that somebody has recognized as the teacher of a file. The value is
 * their own identifier: two of them can have the same name.
 */
export const NAMED_TEACHER = 'csv-teacher-name'

/**
 * Reads all that an import is compared with, in the transaction that locks it.
 */
export async function readSchoolState(
  year: SchoolYear,
  rights: Rights,
  source: ImportSource,
  client: TransactionClientContract
): Promise<SchoolState> {
  const day = rights.day > year.startsOn ? rights.day : year.startsOn
  const groups = await Group.query({ client }).where('schoolYearId', year.id).orderBy('id')
  const levels = await Level.query({ client }).orderBy('position').orderBy('id')
  const trainings = await Training.query({ client }).orderBy('id')
  const subjects = await Subject.query({ client }).orderBy('createdAt').orderBy('id')
  const sites = await Site.query({ client }).orderBy('id')
  const roomTypes = await RoomType.query({ client }).orderBy('id')
  const rooms = await Room.query({ client }).preload('types').orderBy('id')
  const links = await Guardianship.query({ client }).orderBy('startsOn').orderBy('id')
  const relatives = await new FamilyService(client).relativesOf(rights.personId)
  const pairs = await client.from('subject_teachers').select('subject_id', 'teacher_id')
  const heads = await HeadTeacher.query({ client })
    .whereIn(
      'groupId',
      groups.map(({ id }) => id)
    )
    .where((open) => open.whereNull('endsOn').orWhere('endsOn', '>=', day))
  const imported = await client.from('imported_values').select('row_id', 'field', 'digest')
  const isLent = isOnlyLent(rights, 'import.run')
  const slots = await DaySlot.query({ client })
    .where('schoolYearId', year.id)
    .orderBy('weekday')
    .orderBy('startMinute')
  const week = await WeekKind.query({ client }).where('schoolYearId', year.id).first()

  return {
    day: rights.day,
    yearId: year.id,
    yearEndsOn: year.endsOn,
    authorId: rights.personId,
    isLent,
    isAdmin: rights.can('staff.manage'),
    relatives: relatives.add(rights.personId),
    closedGroupIds: isLent ? await findClosedGroups(rights, client) : new Set(),
    closedLevelIds: new Set(isLent ? rights.ownLevelIds : []),
    levels: levels.map(({ id, name }) => ({ id, name })),
    trainings: trainings.map(({ id, name, shortName, levelId, hasElectives }) => ({
      ...{ id, name, shortName, levelId, hasElectives },
    })),
    groups: groups.map(({ id, kind, name, levelId, isWaiting }) => ({
      ...{ id, kind, name, levelId, isWaiting },
    })),
    subjects: subjects.map(({ id, name, shortName, code, isElective, wholeId }) => ({
      ...{ id, name, shortName, code, isElective, wholeId },
    })),
    sites: sites.map(({ id, name }) => ({ id, name })),
    roomTypes: roomTypes.map(({ id, name }) => ({ id, name })),
    rooms: rooms.map(({ id, name, siteId, capacity, types }) => ({
      id,
      name,
      siteId,
      capacity,
      typeIds: types.map((type) => type.id),
    })),
    courses: await readCourses(year, day, client),
    people: await readPeople(rights.day, links, source, client),
    choices: await readKnownChoices(year.id, client),
    nextLevels: await readNextLevels(year, rights.day, client),
    formerPlaces: await readFormerPlaces(year, rights.day, client),
    enrolments: await readEnrolments(
      groups.map(({ id }) => id),
      day,
      client
    ),
    guardianships: links.map(({ pupilId, guardianId, access, endsOn }) => ({
      pupilId,
      guardianId,
      access,
      isEnded: endsOn !== null && endsOn < rights.day,
    })),
    subjectTeachers: new Set(
      pairs.map(({ subject_id: subject, teacher_id: teacher }) => `${subject} ${teacher}`)
    ),
    headTeachers: new Set(heads.map(({ groupId, teacherId }) => `${groupId} ${teacherId}`)),
    imported: new Map(
      imported.map(({ row_id: row, field, digest }) => [`${row} ${field}`, digest])
    ),
    slots: slots.map((slot) => ({
      weekday: slot.weekday,
      startMinute: slot.startMinute,
      endMinute: slot.endMinute,
      countedMinutes: slot.countedMinutes,
      hasBreakAfter: slot.hasBreakAfter,
      continuesHour: slot.continuesHour,
    })),
    usesWeeks: week !== null,
    canBuild: rights.can('timetable.build'),
  }
}

async function readKnownChoices(schoolYearId: string, client: TransactionClientContract) {
  const choices = new Map<string, KnownChoice>()
  const chosen = await PupilChoice.query({ client }).where({ schoolYearId }).preload('subjects')
  const nothing = { levelId: null, subjectIds: [], optionIds: null, trainingId: null }
  for (const { pupilId, levelId, subjects } of chosen)
    choices.set(pupilId, { ...nothing, levelId, subjectIds: subjects.map(({ id }) => id) })
  const followed = await PupilOption.query({ client }).where({ schoolYearId }).preload('subjects')
  for (const { pupilId, subjects } of followed) {
    const known = choices.get(pupilId) ?? nothing
    choices.set(pupilId, { ...known, optionIds: subjects.map(({ id }) => id) })
  }
  for (const { pupilId, trainingId } of await PupilTraining.query({ client }).where({
    schoolYearId,
  }))
    choices.set(pupilId, { ...(choices.get(pupilId) ?? nothing), trainingId })
  return choices
}

async function readFormerPlaces(year: SchoolYear, day: string, client: TransactionClientContract) {
  const places = new Map<string, FormerPlace>()
  const former = await findFormerYear(year, day)
  if (!former) return places
  const { endsOn } = await SchoolYear.findOrFail(former.id, { client })
  const links: Enrolment[] = await withoutDeparture(
    activeOn(Enrolment.query({ client }), former.day)
      .where('kind', 'class')
      .whereHas('group', (group) => group.where('schoolYearId', former.id))
      .preload('group'),
    'pupil_id'
  )
  for (const { pupilId, startsOn, group } of links)
    places.set(pupilId, { className: group.name, since: startsOn, endsOn })
  return places
}

/**
 * The classes that a borrower already reaches: a pupil who joins them would stay
 * visible after the loan.
 */
async function findClosedGroups({ personId, day }: Rights, client: TransactionClientContract) {
  const taught = await client
    .from('teachings')
    .join('course_groups', 'course_groups.course_id', 'teachings.course_id')
    .where('teachings.teacher_id', personId)
    .where((open) => open.whereNull('teachings.ends_on').orWhere('teachings.ends_on', '>=', day))
    .select('course_groups.group_id')
  return new Set(taught.map((row) => row.group_id as string))
}

async function readCourses(year: SchoolYear, day: string, client: TransactionClientContract) {
  const courses = await Course.query({ client })
    .where('schoolYearId', year.id)
    .preload('groups', (groups) => groups.select('id'))
    .preload('teachings', (teachings) =>
      teachings.where((open) => open.whereNull('endsOn').orWhere('endsOn', '>=', day))
    )
    .orderBy('id')
  return courses.map(({ id, subjectId, weeklyMinutes, groups, teachings }) => ({
    id,
    subjectId,
    weeklyMinutes,
    groupIds: groups.map((group) => group.id),
    teacherIds: teachings.map(({ teacherId }) => teacherId),
  }))
}

/**
 * The first enrolment comes last: it is the one that counts for a pupil who
 * changes class later in the year.
 */
async function readEnrolments(groupIds: string[], day: string, client: TransactionClientContract) {
  const enrolments = await Enrolment.query({ client })
    .whereIn('groupId', groupIds)
    .where((open) => open.whereNull('endsOn').orWhere('endsOn', '>=', day))
    .orderBy('startsOn', 'desc')
    .orderBy('id')
  return enrolments.map(({ pupilId, groupId, kind, startsOn }) => ({
    pupilId,
    groupId,
    kind,
    startsOn,
  }))
}

/**
 * A pupil often lives at the address of a guardian who hides it: theirs is as
 * confidential, whatever the dates of the link.
 */
async function readPeople(
  day: string,
  links: Guardianship[],
  source: ImportSource,
  client: TransactionClientContract
): Promise<KnownPerson[]> {
  const people = await Person.query({ client }).orderBy('lastName').orderBy('id')
  const enrolments = await Enrolment.query({ client }).select('pupilId', 'endsOn')
  const teachings = await Teaching.query({ client }).distinct('teacherId')
  const listed = await client.from('subject_teachers').distinct('teacher_id')
  const origins = await client.from('person_origins').select('person_id', 'system', 'value')

  const former = new Set(enrolments.map(({ pupilId }) => pupilId))
  const current = new Set(
    enrolments.filter(({ endsOn }) => !endsOn || endsOn >= day).map(({ pupilId }) => pupilId)
  )
  const guardians = new Set(links.map(({ guardianId }) => guardianId))
  const teachers = new Set([
    ...teachings.map(({ teacherId }) => teacherId),
    ...listed.map((row) => row.teacher_id as string),
  ])
  const hiding = new Set(
    people.filter((person) => person.isContactConfidential).map(({ id }) => id)
  )
  const hidden = new Set([
    ...hiding,
    ...links.filter(({ guardianId }) => hiding.has(guardianId)).map(({ pupilId }) => pupilId),
  ])
  const systems = new Map<string, Map<string, string>>()
  for (const { person_id: id, system, value } of origins) {
    systems.set(id, (systems.get(id) ?? new Map()).set(system, value))
  }

  return people.map((person) => {
    const own = systems.get(person.id)
    const isNamedTeacher = own?.has(NAMED_TEACHER) ?? false
    const numbers = ROLES.flatMap((role) => {
      const number = own?.get(systemOf(role, source))
      return number ? [[role, number] as const] : []
    })
    return {
      ref: person.id,
      lastName: person.lastName,
      firstName: person.firstName,
      usageName: person.usageName,
      birthDate: person.birthDate,
      contactEmail: person.contactEmail,
      phone: person.phone,
      postalAddress: person.postalAddress,
      nationalNumber: person.nationalNumber,
      birthPlace: person.birthPlace,
      staffNumber: openStaffNumber(person),
      isContactConfidential: hidden.has(person.id),
      isPupil: current.has(person.id),
      wasPupil: former.has(person.id),
      isGuardian: guardians.has(person.id),
      isTeacher: isNamedTeacher || teachers.has(person.id),
      numbers: Object.fromEntries(numbers),
      isNamedTeacher,
    }
  })
}
