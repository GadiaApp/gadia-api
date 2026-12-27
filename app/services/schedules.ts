import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import ClosedPeriod from '#models/closed_period'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import Occurrence from '#models/occurrence'
import Person from '#models/person'
import Room from '#models/room'
import SchoolYear from '#models/school_year'
import { activeOn, dayWithin } from '#services/calendar'
import { byLabel, byName, describeName } from '#services/names'
import { isChanged } from '#services/occurrences/plan'

export interface Days {
  from: string
  to: string
}

/**
 * Whose lessons are read. Without anybody, all those of the school.
 */
export type ScheduleOwner =
  | { kind: 'pupil' | 'group' | 'teacher' | 'room'; id: string }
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

/**
 * A class also has the lessons of the groups where some of its pupils are.
 */
const OF_GROUP = `exists (
  select from occurrence_groups l
  where l.occurrence_id = occurrences.id and (l.group_id = ? or l.group_id in (
    select other.group_id from enrolments e
      join groups g on g.id = e.group_id and g.kind = 'class'
      join enrolments other on other.pupil_id = e.pupil_id
    where e.group_id = ? and ${ACTIVE('e')} and ${ACTIVE('other')})))`

const OF_TEACHER = `exists (select from occurrence_teachers l
  where l.occurrence_id = occurrences.id and l.teacher_id = ?)`

const OF_ROOM = `exists (select from occurrence_rooms l
  where l.occurrence_id = occurrences.id and l.room_id = ?)`

function keepOwn(query: OccurrenceQuery, owner: ScheduleOwner) {
  switch (owner.kind) {
    case 'pupil':
      return query.whereRaw(OF_PUPIL, [owner.id])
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
  const { id, name, shortName, colour } = one.course.subject
  return {
    id: one.id,
    date: one.heldOn,
    startMinute: one.startMinute,
    endMinute: one.endMinute,
    isCancelled: one.isCancelled,
    isChanged: isChanged({ ...one.$attributes } as Parameters<typeof isChanged>[0]),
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
 * Reads the published lessons between two days, both included. A draft never
 * shows here: it has no real lesson.
 */
export async function readSchedule(owner: ScheduleOwner, { from, to }: Days) {
  const query = keepOwn(Occurrence.query().whereBetween('heldOn', [from, to]), owner)
  const lessons = await query
    .preload('course', (course) => course.preload('subject'))
    .preload('groups')
    .preload('teachers')
    .preload('rooms')
    .orderBy('heldOn')
    .orderBy('startMinute')
    .orderBy('id')
  const closures = await ClosedPeriod.query()
    .where('startsOn', '<=', to)
    .where('endsOn', '>=', from)
    .orderBy('startsOn')
    .orderBy('name')
  return {
    closures: closures.map(({ name, kind, startsOn, endsOn }) => ({
      name,
      kind,
      startsOn,
      endsOn,
    })),
    lessons: lessons.map(describe),
  }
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
