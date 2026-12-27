import { DateTime } from 'luxon'
import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import ClosedPeriod from '#models/closed_period'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import Occurrence from '#models/occurrence'
import Person from '#models/person'
import Room from '#models/room'
import SchoolYear from '#models/school_year'
import Timetable from '#models/timetable'
import WeekKind from '#models/week_kind'
import { activeOn, dayWithin } from '#services/calendar'
import { byLabel, byName, describeName } from '#services/names'
import { pupilsOf } from '#services/pupil_scope'
import { readSlots } from '#services/school_hours'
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
      return query.whereRaw(OF_ROOM, [owner.id])
    case 'school':
      return query
  }
}

/**
 * "planned" gives the first place of a lesson that was moved.
 */
function describe(one: Occurrence) {
  const { id, name, shortName, colour } = one.subject
  return {
    id: one.id,
    date: one.heldOn,
    startMinute: one.startMinute,
    endMinute: one.endMinute,
    isCancelled: one.isCancelled,
    hasOtherTeachers: one.hasOwnTeachers,
    hasOtherRooms: one.hasOwnRooms,
    planned: one.isMoved
      ? {
          date: one.plannedOn,
          startMinute: one.plannedStartMinute,
          endMinute: one.plannedEndMinute,
        }
      : null,
    subject: { id, name, shortName, colour },
    groups: one.groups
      .map((group) => ({ id: group.id, kind: group.kind, name: group.name }))
      .sort(byLabel),
    teachers: one.teachers.map(describeName).sort(byName),
    rooms: one.rooms.map((room) => ({ id: room.id, name: room.name })).sort(byLabel),
  }
}

/**
 * Everything that a lesson shows
 */
const withDetails = (query: OccurrenceQuery) =>
  query
    .preload('subject')
    .preload('groups')
    .preload('teachers')
    .preload('rooms')
    .orderBy('heldOn')
    .orderBy('startMinute')
    .orderBy('id')

/**
 * The first lesson after a day: it tells when the lessons start again after the
 * holidays.
 */
async function findNext(owner: ScheduleOwner, day: string) {
  const query = keepOwn(Occurrence.query().where('heldOn', '>', day), owner)
  const next = await withDetails(query.where('isCancelled', false)).first()
  return next && describe(next)
}

/**
 * The hours, the letters of the weeks, and whether a timetable is published.
 */
async function readFrame({ from, to }: Days) {
  const year = await findYear(from)
  if (!year) return { isPublished: false, weeks: [], slots: [] }
  const monday = DateTime.fromISO(from).startOf('week').toISODate()!
  const weeks = await WeekKind.query()
    .where('schoolYearId', year.id)
    .whereBetween('monday', [monday, to])
    .orderBy('monday')
  const published = await Timetable.query()
    .where({ schoolYearId: year.id, state: 'published' })
    .first()
  const { slots } = await readSlots(year.id)
  return {
    isPublished: published !== null,
    weeks: weeks.map(({ monday: first, kind }) => ({ monday: first, kind })),
    slots: slots.map(({ weekday, startMinute, endMinute, hasBreakAfter }) => ({
      weekday,
      startMinute,
      endMinute,
      hasBreakAfter,
    })),
  }
}

/**
 * Reads the published lessons between two days, both included. A draft never
 * shows here: it has no real lesson.
 */
export async function readSchedule(owner: ScheduleOwner, { from, to }: Days) {
  const lessons = await withDetails(
    keepOwn(Occurrence.query().whereBetween('heldOn', [from, to]), owner)
  )
  const closures = await ClosedPeriod.query()
    .where('startsOn', '<=', to)
    .where('endsOn', '>=', from)
    .orderBy('startsOn')
    .orderBy('name')
  return {
    ...(await readFrame({ from, to })),
    closures: closures.map(({ name, kind, startsOn, endsOn }) => ({
      name,
      kind,
      startsOn,
      endsOn,
    })),
    lessons: lessons.map(describe),
    next: await findNext(owner, to),
  }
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
  if (rights.roles.includes('teacher')) {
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
