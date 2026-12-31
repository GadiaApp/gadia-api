import { DateTime } from 'luxon'
import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import ClosedPeriod from '#models/closed_period'
import Enrolment from '#models/enrolment'
import FormerOccurrence from '#models/former_occurrence'
import Group from '#models/group'
import Occurrence from '#models/occurrence'
import Person from '#models/person'
import Room from '#models/room'
import SchoolYear from '#models/school_year'
import TeacherAbsence from '#models/teacher_absence'
import Timetable from '#models/timetable'
import WeekKind from '#models/week_kind'
import { activeOn, dayWithin } from '#services/calendar'
import { readRoomBookings } from '#services/bookings/room_bookings'
import { covers } from '#services/day_changes/period'
import {
  HAS_OTHER_ROOMS,
  isRoomOpen,
  hasOtherRooms,
  roomTypeOf,
  withRoomChoice,
} from '#services/day_changes/room_types'
import { byLabel, byName, describeName } from '#services/names'
import { isShown, readFormer } from '#services/former_lessons'
import { markAway } from '#services/outing_marks'
import { pupilsOf } from '#services/pupil_scope'
import { readSlots } from '#services/school_hours'
import { isWorkRole } from '#contracts/rights'
import type { Rights } from '#services/rights_service'

export interface Days {
  from: string
  to: string
}

/**
 * Whose lessons are read. Without anybody, all those of the school.
 */
export type ScheduleOwner =
  | {
      kind: 'pupil'
      id: string

      /**
       * Keeps the classes and groups of this day for the whole period, so that
       * nothing tells of a former or a planned one. Null shows those of each day.
       */
      groupsOn: string | null

      /**
       * The pupil and their family: what was changed in the evening waits for
       * the next morning
       */
      isFamily: boolean
    }
  | { kind: 'group' | 'teacher' | 'room'; id: string }
  | { kind: 'school' }

type OccurrenceQuery = ModelQueryBuilderContract<typeof Occurrence, Occurrence>

const ACTIVE = (table: string) =>
  `${table}.starts_on <= occurrences.held_on
    and (${table}.ends_on is null or ${table}.ends_on >= occurrences.held_on)`

/**
 * The lessons of a pupil follow the groups that they have on each day.
 */
const OF_PUPIL = `exists (
  select from occurrence_groups l join enrolments e on e.group_id = l.group_id
  where l.occurrence_id = occurrences.id and e.pupil_id = ? and ${ACTIVE('e')})`

const OF_PUPIL_ON = `exists (
  select from occurrence_groups l join enrolments e on e.group_id = l.group_id
  where l.occurrence_id = occurrences.id and e.pupil_id = ?
    and e.starts_on <= ? and (e.ends_on is null or e.ends_on >= ?))`

/**
 * A class also has the lessons of the groups where some of its pupils are, on the
 * days when they are in both. These days are found once for each group, and not
 * again for each lesson of the year.
 */
const OF_GROUP = `occurrences.id in (
  select l.occurrence_id from occurrence_groups l where l.group_id = ?
  union all
  select l.occurrence_id from (
    select distinct other.group_id,
      greatest(e.starts_on, other.starts_on) as first_day,
      least(e.ends_on, other.ends_on) as last_day
    from enrolments e
      join groups g on g.id = e.group_id and g.kind = 'class'
      join enrolments other on other.pupil_id = e.pupil_id
    where e.group_id = ?
  ) shared
    join occurrence_groups l on l.group_id = shared.group_id
    join occurrences o on o.id = l.occurrence_id
  where o.held_on >= shared.first_day
    and (shared.last_day is null or o.held_on <= shared.last_day))`

const OF_TEACHER = `exists (select from occurrence_teachers l
  where l.occurrence_id = occurrences.id and l.teacher_id = ?)`

const OF_ROOM = `exists (select from occurrence_rooms l
  where l.occurrence_id = occurrences.id and l.room_id = ?)`

function keepOwn(query: OccurrenceQuery, owner: ScheduleOwner) {
  switch (owner.kind) {
    case 'pupil':
      return owner.groupsOn
        ? query.whereRaw(OF_PUPIL_ON, [owner.id, owner.groupsOn, owner.groupsOn])
        : query.whereRaw(OF_PUPIL, [owner.id])
    case 'group':
      return query.whereRaw(OF_GROUP, [owner.id, owner.id])
    case 'teacher':
      return query.whereRaw(OF_TEACHER, [owner.id])
    case 'room':
      return query.where('isRoomPending', false).whereRaw(OF_ROOM, [owner.id])
    case 'school':
      return query
  }
}

/**
 * "roomType" is there when the timetable only gives a type of room: which one is chosen later, and
 * nobody then reads that the room has changed. "planned" gives the first place of a lesson that was moved.
 */
export function describeLesson(one: Occurrence) {
  const { id, name, shortName, colour, isGeneric } = one.subject
  return {
    id: one.id,
    date: one.heldOn,
    startMinute: one.startMinute,
    endMinute: one.endMinute,
    isCancelled: one.isCancelled,
    hasOtherTeachers: one.hasOwnTeachers,
    hasOtherRooms: hasOtherRooms(one),
    roomType: roomTypeOf(one)?.name ?? null,

    /**
     * The timetable tells of no room: to say which one is not a change
     */
    isRoomOpen: isRoomOpen(one),
    planned: one.isMoved
      ? {
          date: one.plannedOn,
          startMinute: one.plannedStartMinute,
          endMinute: one.plannedEndMinute,
        }
      : null,
    subject: { id, name, shortName, colour, isGeneric },
    groups: one.groups
      .map((group) => ({ id: group.id, kind: group.kind, name: group.name }))
      .sort(byLabel),
    teachers: one.teachers.map(describeName).sort(byName),
    replacedTeachers: one.replacedTeachers.map(describeName).sort(byName),
    rooms: one.isRoomPending
      ? []
      : one.rooms.map((room) => ({ id: room.id, name: room.name })).sort(byLabel),

    /**
     * A room is kept for the lesson, or will be: nobody is told which one yet
     */
    isRoomPending: one.isRoomPending,

    /**
     * Added by hand, outside any timetable
     */
    isExtra: one.isExtra,
    title: one.title,

    /**
     * What the pupils have to know or to bring
     */
    note: one.note,

    /**
     * Another lesson has its pupils
     */
    isReplaced: one.replacedById !== null,

    /**
     * The lesson goes on for others while this class is out
     */
    isAway: false,
  }
}

/**
 * Everything that a lesson shows
 */
export const withDetails = (query: OccurrenceQuery) =>
  query
    .preload('subject')
    .preload('groups')
    .preload('teachers')
    .preload('replacedTeachers')
    .preload('rooms')
    .preload('lesson', withRoomChoice)
    .orderBy('heldOn')
    .orderBy('startMinute')
    .orderBy('id')

export type ShownLesson = ReturnType<typeof describeLesson>

const byTime = (one: ShownLesson, other: ShownLesson) =>
  one.date.localeCompare(other.date) || one.startMinute - other.startMinute

type Family = Extract<ScheduleOwner, { kind: 'pupil' }>

const isForFamily = (owner: ScheduleOwner): owner is Family =>
  owner.kind === 'pupil' && owner.isFamily

/**
 * Reads the lessons of a period as this owner sees them now.
 */
async function readLessons(owner: ScheduleOwner, { from, to }: Days): Promise<ShownLesson[]> {
  const query = keepOwn(Occurrence.query().whereBetween('heldOn', [from, to]), owner)
  if (!isForFamily(owner)) {
    const lessons = await withDetails(query)
    return lessons.map(describeLesson)
  }
  const current = await withDetails(query.where(isShown))
  const former = await readFormer(owner, (waiting) => waiting.whereBetween('heldOn', [from, to]))
  return [...current.map(describeLesson), ...former].sort(byTime)
}

/**
 * The first lesson after a day: it tells when the lessons start again after the
 * holidays.
 */
async function findNext(owner: ScheduleOwner, day: string) {
  const query = keepOwn(Occurrence.query().where('heldOn', '>', day), owner)
  const isFamily = isForFamily(owner)
  if (isFamily) query.where(isShown)
  const next = await withDetails(query.where('isCancelled', false)).first()
  const former = isFamily
    ? await readFormer(owner, (waiting) =>
        waiting
          .where('heldOn', '>', day)
          .where('isCancelled', false)
          .orderBy('heldOn')
          .orderBy('startMinute')
          .limit(1)
      )
    : []
  const found = [...(next ? [describeLesson(next)] : []), ...former].sort(byTime)
  const [first = null] = await markAway(owner, found.slice(0, 1))
  return first
}

/**
 * Tells that a timetable is published. A family only knows it with its first
 * lessons, when it was published in the evening.
 */
async function isTimetablePublished(schoolYearId: string, isFamily: boolean) {
  const published = await Timetable.query().where({ schoolYearId, state: 'published' }).first()
  if (!published || !isFamily) return published !== null
  const waiting = await Occurrence.query()
    .where({ schoolYearId })
    .where('shownAt', '>', DateTime.now().toJSDate())
    .first()
  if (!waiting) return true
  const shown = await Occurrence.query().where({ schoolYearId }).where(isShown).first()
  return shown !== null || (await FormerOccurrence.query().where({ schoolYearId }).first()) !== null
}

/**
 * The hours, the letters of the weeks, and whether a timetable is published.
 */
async function readFrame(owner: ScheduleOwner, { from, to }: Days) {
  const year = await findYear(from)
  if (!year) return { isPublished: false, weeks: [], slots: [] }
  const monday = DateTime.fromISO(from).startOf('week').toISODate()!
  const weeks = await WeekKind.query()
    .where('schoolYearId', year.id)
    .whereBetween('monday', [monday, to])
    .orderBy('monday')
  const isPublished = await isTimetablePublished(year.id, isForFamily(owner))
  const { slots } = await readSlots(year.id)
  return {
    isPublished,
    weeks: weeks.map(({ monday: first, kind }) => ({ monday: first, kind })),
    slots: slots.map(({ weekday, startMinute, endMinute, hasBreakAfter, hasRecessAfter }) => ({
      weekday,
      startMinute,
      endMinute,
      hasBreakAfter,
      hasRecessAfter: hasRecessAfter ?? false,
    })),
  }
}

/**
 * What a teacher is asked for elsewhere. An absence never shows here.
 */
async function listDuties(teacherId: string, { from, to }: Days) {
  const duties = await TeacherAbsence.query()
    .where({ teacherId, kind: 'duty' })
    .where('startsOn', '<=', to)
    .where('endsOn', '>=', from)
    .orderBy('startsOn')
    .orderBy('startMinute')
  return duties.map(({ title, startsOn, startMinute, endsOn, endMinute }) => ({
    title: title!,
    startsOn,
    startMinute,
    endsOn,
    endMinute,
  }))
}

/**
 * What keeps a room for something else than a lesson. Only those who read the timetable of a room, or
 * of the whole school, know it.
 */
async function listRoomBookings(owner: ScheduleOwner, days: Days) {
  if (owner.kind !== 'room' && owner.kind !== 'school') return []
  const bookings = await readRoomBookings(days, owner.kind === 'room' ? [owner.id] : undefined)
  return bookings.map(({ id, kind, title, room, startsOn, startMinute, endsOn, endMinute }) => ({
    id,
    kind,
    title,
    room: { id: room.id, name: room.name },
    startsOn,
    startMinute,
    endsOn,
    endMinute,
  }))
}

/**
 * Reads the published lessons between two days, both included. A draft never
 * shows here: it has no real lesson.
 */
export async function readSchedule(owner: ScheduleOwner, { from, to }: Days) {
  const lessons = await markAway(owner, await readLessons(owner, { from, to }))
  const closed = ClosedPeriod.query()
    .where('startsOn', '<=', to)
    .where('endsOn', '>=', from)
    .orderBy('startsOn')
    .orderBy('name')
  if (isForFamily(owner)) {
    const now = DateTime.now().toJSDate()
    closed.where((shown) => shown.whereNull('shownAt').orWhere('shownAt', '<=', now))
  }
  const closures = await closed
  return {
    ...(await readFrame(owner, { from, to })),
    closures: closures.map(({ name, kind, startsOn, endsOn }) => ({
      name,
      kind,
      startsOn,
      endsOn,
    })),
    lessons,
    duties: owner.kind === 'teacher' ? await listDuties(owner.id, { from, to }) : [],
    bookings: await listRoomBookings(owner, { from, to }),
    next: await findNext(owner, to),
  }
}

const isChanged = (one: ShownLesson) =>
  one.isCancelled ||
  one.isAway ||
  one.isExtra ||
  one.planned !== null ||
  one.hasOtherRooms ||
  one.replacedTeachers.length > 0

/**
 * Lists the lessons of the next days that differ from the usual ones. A teacher
 * also reads those that somebody else gives instead.
 */
export async function listChanges(owner: ScheduleOwner, { from, to }: Days) {
  const left = keepOwn(
    Occurrence.query()
      .where({ isMoved: true })
      .whereBetween('plannedOn', [from, to])
      .whereNotBetween('heldOn', [from, to]),
    owner
  )
  if (isForFamily(owner)) left.where(isShown)
  const gone = await withDetails(left)
  const former = isForFamily(owner)
    ? await readFormer(owner, (waiting) =>
        waiting
          .where('isMoved', true)
          .whereBetween('plannedOn', [from, to])
          .whereNotBetween('heldOn', [from, to])
      )
    : []
  const movedAway = [...gone.map(describeLesson), ...former]
  const inside = await readLessons(owner, { from, to })
  const own = await markAway(owner, [...inside, ...movedAway].sort(byTime))
  if (owner.kind !== 'teacher') return own.filter(isChanged)
  const given = await withDetails(
    Occurrence.query()
      .whereBetween('heldOn', [from, to])
      .whereHas('replacedTeachers', (teacher) => teacher.where('people.id', owner.id))
  )
  const known = new Set(own.map(({ id }) => id))
  const others = given.map(describeLesson).filter(({ id }) => !known.has(id))
  return [...own.filter(isChanged), ...others].sort(byTime)
}

/**
 * Somebody at work who does not teach can still be asked to take a meeting or a study period
 */
async function hasLessonsToGive({ personId, day, roles }: Rights) {
  if (!roles.some(isWorkRole)) return false
  const next = await keepOwn(Occurrence.query().where('heldOn', '>=', day), {
    kind: 'teacher',
    id: personId,
  }).first()
  return next !== null
}

/**
 * Lists the timetables that are about a person: the lessons that they give,
 * their own as a pupil, then those of their children. It follows the right of
 * each of them, so that a guardian without access finds nobody.
 */
export async function listOwnSchedules(rights: Rights) {
  const family = rights
    .of('pupil.timetable')
    .filter(({ scope }) => scope.kind === 'self' || scope.kind === 'children')
    .map((grant) => pupilsOf(grant, rights.day))
  const found: { kind: 'teacher' | 'pupil'; people: Person[] }[] = []
  if (rights.roles.includes('teacher') || (await hasLessonsToGive(rights))) {
    found.push({ kind: 'teacher', people: await Person.query().where('id', rights.personId) })
  }
  for (const { sql, bindings } of family) {
    const people = await Person.query().whereRaw(`people.id in (${sql})`, bindings as string[])
    found.push({ kind: 'pupil', people })
  }
  const pupilIds = found.flatMap(({ kind, people }) =>
    kind === 'pupil' ? people.map(({ id }) => id) : []
  )
  const classes = await activeOn(
    Enrolment.query().where('kind', 'class').whereIn('pupilId', pupilIds).preload('group'),
    rights.day
  )
  const classOf = new Map(classes.map(({ pupilId, group }) => [pupilId, group.name]))
  return found.flatMap(({ kind, people }) =>
    people
      .map(describeName)
      .sort(byName)
      .map((person) => ({ kind, ...person, className: classOf.get(person.id) ?? null }))
  )
}

export type OwnSchedule = Awaited<ReturnType<typeof listOwnSchedules>>[number]

/**
 * A family only sees what is already shown to it.
 */
export const ownerOf = ({ kind, id }: OwnSchedule): ScheduleOwner =>
  kind === 'pupil' ? { kind, id, groupsOn: null, isFamily: true } : { kind, id }

/**
 * Reads the lessons of a timetable that a person can call their own.
 */
export async function readOwnLessons(own: OwnSchedule, days: Days) {
  const owner = ownerOf(own)
  return markAway(owner, await readLessons(owner, days))
}

/**
 * The year of a day, or else the nearest one to come, or the last one.
 */
async function findYear(day: string) {
  const next = await SchoolYear.query().where('endsOn', '>=', day).orderBy('startsOn').first()
  return next ?? (await SchoolYear.query().orderBy('startsOn', 'desc').first())
}

/**
 * Lists what a timetable can be shown for. "classIds" tells which classes a
 * group takes its pupils from.
 */
export async function listScheduleOwners(asked: string) {
  const year = await findYear(asked)
  const rooms = await Room.query().where('isActive', true)
  const shown = { rooms: rooms.map(({ id, name }) => ({ id, name })).sort(byLabel) }
  if (!year) return { ...shown, groups: [], teachers: [] }

  const day = dayWithin(year, asked)
  const groups = await Group.query().where('schoolYearId', year.id)
  const enrolments = await activeOn(
    Enrolment.query().whereIn(
      'groupId',
      groups.map(({ id }) => id)
    ),
    day
  )
  const classOf = new Map(
    enrolments
      .filter(({ kind }) => kind === 'class')
      .map(({ pupilId, groupId }) => [pupilId, groupId])
  )
  const classesOf = new Map<string, Set<string>>()
  for (const { groupId, pupilId } of enrolments) {
    const classId = classOf.get(pupilId)
    if (!classId) continue
    classesOf.set(groupId, (classesOf.get(groupId) ?? new Set()).add(classId))
  }
  const teachers = await Person.query().whereHas('teachings', (teaching) =>
    teaching.whereHas('course', (course) => course.where('schoolYearId', year.id))
  )
  return {
    ...shown,
    groups: groups
      .map(({ id, kind, name }) => ({
        id,
        kind,
        name,
        classIds: kind === 'class' ? [id] : [...(classesOf.get(id) ?? [])].sort(),
      }))
      .sort(byLabel),
    teachers: teachers.map(describeName).sort(byName),
  }
}

/**
 * A lesson for the displays: it also tells which groups they never name, and
 * when it was last changed.
 */
const describeReal = (one: Occurrence) => ({
  ...describeLesson(one),
  hiddenGroupIds: one.groups.filter((group) => group.isHiddenOnDisplays).map(({ id }) => id),
  changedAt: one.changedAt?.toUTC().toISO() ?? null,
})

export type RealLesson = ReturnType<typeof describeReal>

/**
 * Lists the lessons of a day that take place in a room of these types, which nobody has chosen yet
 */
export async function readWaitingLessons(day: string, roomIds: string[]): Promise<RealLesson[]> {
  const lessons = await withDetails(
    Occurrence.query()
      .where({ heldOn: day, isCancelled: false })
      .where((open) => open.where('isRoomPending', true).orWhereDoesntHave('rooms', (room) => room))
      .whereHas('lesson', (lesson) =>
        lesson.whereHas('roomType', (type) =>
          type.whereRaw(
            `exists (select from room_type_links k
              where k.room_type_id = room_types.id and k.room_id = any(?))`,
            [roomIds]
          )
        )
      )
  )
  return lessons.filter((one) => roomTypeOf(one) !== null).map(describeReal)
}

/**
 * Reads the real lessons of a day, in some rooms or in all of them.
 */
export async function readRealLessons(day: string, roomIds?: string[]): Promise<RealLesson[]> {
  const query = Occurrence.query().where('heldOn', day)
  if (roomIds)
    query
      .where('isRoomPending', false)
      .whereHas('rooms', (room) => room.whereIn('rooms.id', roomIds))
  const lessons = await withDetails(query)
  return lessons.map(describeReal)
}

/**
 * Reads the lessons of a day that were changed. One whose teacher is away still
 * waits for a decision: it is left out.
 */
export async function readDecidedChanges(day: string): Promise<RealLesson[]> {
  const lessons = await withDetails(
    Occurrence.query()
      .where((held) => held.where('heldOn', day).orWhere('plannedOn', day))
      .where((changed) => {
        changed.where('isCancelled', true).orWhere('isMoved', true).orWhereRaw(HAS_OTHER_ROOMS)
        changed.orWhere('isExtra', true)
        changed.orWhereHas('replacedTeachers', (teacher) => teacher)
      })
  )
  const absences = await TeacherAbsence.query()
    .whereIn(
      'teacherId',
      lessons.flatMap(({ teachers }) => teachers.map(({ id }) => id))
    )
    .where('startsOn', '<=', day)
    .where('endsOn', '>=', day)
  const waits = (one: Occurrence) =>
    !one.isCancelled &&
    one.teachers.some(({ id }) =>
      absences.some((absence) => absence.teacherId === id && covers(absence, one))
    )
  return lessons.filter((one) => !waits(one)).map(describeReal)
}

/**
 * Reads the lessons of a day that usually take place in a room, and that were
 * moved to another one.
 */
export async function readLeavingLessons(day: string, roomId: string): Promise<RealLesson[]> {
  const lessons = await withDetails(
    Occurrence.query()
      .where('plannedOn', day)
      .where((changed) => changed.where('isMoved', true).orWhere('hasOwnRooms', true))
      .whereRaw(
        `exists (select from lesson_rooms l where l.lesson_id = occurrences.lesson_id
          and l.room_id = ?)`,
        [roomId]
      )
  )
  return lessons
    .filter((one) => one.heldOn !== day || one.rooms.every(({ id }) => id !== roomId))
    .map(describeReal)
}
