import { DateTime } from 'luxon'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import { LessonNotFound } from '#exceptions/day_exceptions'
import Booking from '#models/booking'
import Group from '#models/group'
import GroupAbsence from '#models/group_absence'
import Lesson from '#models/lesson'
import Occurrence from '#models/occurrence'
import RollCall from '#models/roll_call'
import Room from '#models/room'
import SchoolYear from '#models/school_year'
import StaffRole from '#models/staff_role'
import TeacherAbsence from '#models/teacher_absence'
import Teaching from '#models/teaching'
import { activeOn, schoolTime } from '#services/calendar'
import { allowedActions } from '#services/day_changes/allowed_actions'
import { covers, type Period } from '#services/day_changes/period'
import { grantsOver, teachersWithin } from '#services/day_changes/reach'
import { HAS_OTHER_ROOMS, hasOtherRooms } from '#services/day_changes/room_types'
import DaySnapshot, { type Days } from '#services/day_changes/snapshot'
import { findEnd } from '#services/day_changes/usual_length'
import { nextMorning } from '#services/disconnection'
import { byLabel, byName, describeName } from '#services/names'
import { hasBegun, type HeldOccurrence } from '#services/occurrences/plan'
import type { Rights } from '#services/rights_service'
import { stateOf } from '#services/school_calendar'
import { describeLesson, withDetails } from '#services/schedules'
import { solverSettings } from '#services/solver/solver_settings'

const idsOf = (rows: { id: string }[]) => rows.map(({ id }) => id)

const periodOf = ({ startsOn, startMinute, endsOn, endMinute }: Period) => ({
  startsOn,
  startMinute,
  endsOn,
  endMinute,
})

const momentOf = ({ heldOn, startMinute, endMinute }: Occurrence) => ({
  heldOn,
  startMinute,
  endMinute,
})

const COUNTS = `
  select g.occurrence_id as id, count(distinct e.pupil_id)::int as total
  from occurrence_groups g join occurrences o on o.id = g.occurrence_id
    join enrolments e on e.group_id = g.group_id
      and e.starts_on <= o.held_on and (e.ends_on is null or e.ends_on >= o.held_on)
  where g.occurrence_id = any(:ids) group by g.occurrence_id`

async function countPupils(ids: string[], client: QueryClientContract) {
  const { rows } = await client.rawQuery(COUNTS, { ids } as any)
  return new Map<string, number>(
    rows.map(({ id, total }: { id: string; total: number }) => [id, total])
  )
}

const isTouched = (one: Occurrence) =>
  one.isExtra || one.isCancelled || one.isMoved || one.hasOwnTeachers || hasOtherRooms(one)

export interface ExtraMoment {
  day: string
  startMinute: number
  endMinute: number
  groupIds: string[]
  teacherIds: string[]
}

/**
 * What has to be decided on a day, and what already was. The reason of an
 * absence never shows here.
 */
export async function readDay(day: string, rights: Rights, client: QueryClientContract) {
  const teacherAbsences = await TeacherAbsence.query({ client })
    .where('startsOn', '<=', day)
    .where('endsOn', '>=', day)
    .preload('teacher')
  const groupAbsences = await GroupAbsence.query({ client })
    .whereNull('seenUntil')
    .where('startsOn', '<=', day)
    .where('endsOn', '>=', day)
    .preload('group')
  const bookings = await Booking.query({ client })
    .whereNotNull('roomId')
    .where('state', 'accepted')
    .where('startsOn', '<=', day)
    .where('endsOn', '>=', day)
    .preload('room')
  const bookedIds = bookings.flatMap(({ roomId }) => roomId ?? [])
  const absentIds = teacherAbsences.map(({ teacherId }) => teacherId)
  const followed = await teachersWithin(rights, absentIds, client)
  const rows = await withDetails(
    Occurrence.query({ client })
      .where((held) => held.where('heldOn', day).orWhere('plannedOn', day))
      .where((concerned) => {
        concerned.where('isCancelled', true).orWhere('isMoved', true)
        concerned.orWhere('hasOwnTeachers', true).orWhereRaw(HAS_OTHER_ROOMS)
        concerned.orWhere('isExtra', true).orWhere('isRoomPending', true)
        concerned.orWhereHas('rooms', (room) => room.whereIn('rooms.id', bookedIds))
        concerned.orWhereHas('teachers', (teacher) => teacher.whereIn('people.id', absentIds))
      })
  ).preload('author')
  const reached = rows.filter(({ groups }) => grantsOver(rights, groups).length > 0)
  const counts = await countPupils(idsOf(reached), client)
  const describe = (one: Occurrence) => ({
    ...describeLesson(one),
    version: one.version,
    pupilCount: counts.get(one.id) ?? 0,
    hasBegun: hasBegun(one, schoolTime()),
    absentTeacherIds: one.teachers
      .filter(({ id }) =>
        teacherAbsences.some(
          (absence) => absence.teacherId === id && covers(absence, momentOf(one))
        )
      )
      .map(({ id }) => id),
    closedRoomIds: one.rooms
      .filter(({ id }) =>
        bookings.some((booking) => booking.roomId === id && covers(booking, momentOf(one)))
      )
      .map(({ id }) => id),
    isOuting: one.groupAbsenceId !== null,
    changedBy: one.author ? describeName(one.author) : null,
    changedAt: one.changedAt?.toISO() ?? null,
    shownAt: one.shownAt && one.shownAt > DateTime.now() ? one.shownAt.toISO() : null,
  })
  const escortsOf = (outingId: string) =>
    teacherAbsences
      .filter(({ groupAbsenceId }) => groupAbsenceId === outingId)
      .map(({ teacher }) => describeName(teacher))
      .sort(byName)
  const lessons = reached.map((one) => ({ row: one, lesson: describe(one) }))
  const isLeft = ({ row, lesson }: (typeof lessons)[number]) =>
    row.heldOn === day &&
    !row.isCancelled &&
    (lesson.absentTeacherIds.length > 0 || lesson.closedRoomIds.length > 0 || row.isRoomPending)
  return {
    day,
    canRepair: solverSettings() !== null,
    shownAt: nextMorning()?.toISO() ?? null,
    absences: teacherAbsences
      .filter(({ teacherId }) => followed.has(teacherId))
      .map((one) => ({
        id: one.id,
        teacher: describeName(one.teacher),
        kind: one.kind,
        title: one.title,
        ...periodOf(one),
      }))
      .sort((one, other) => byName(one.teacher, other.teacher)),
    outings: groupAbsences
      .filter(({ group }) => grantsOver(rights, [group]).length > 0)
      .map((one) => ({
        id: one.id,
        group: { id: one.group.id, name: one.group.name },
        escorts: escortsOf(one.id),
        ...periodOf(one),
      }))
      .sort((one, other) => byLabel(one.group, other.group)),
    closures: bookings
      .filter(({ kind }) => kind === 'closure')
      .map((one) => ({
        id: one.id,
        version: one.version,
        title: one.title,
        room: { id: one.room.id, name: one.room.name },
        ...periodOf(one),
      }))
      .sort((one, other) => byLabel(one.room, other.room)),
    pending: lessons.filter(isLeft).map(({ lesson }) => lesson),
    settled: lessons
      .filter((one) => !isLeft(one) && isTouched(one.row))
      .map(({ lesson }) => lesson),
  }
}

/**
 * Finds a lesson that this person can change.
 */
async function find(id: string, rights: Rights, client: QueryClientContract) {
  const lesson = await withDetails(Occurrence.query({ client }).where({ id })).first()
  if (!lesson || grantsOver(rights, lesson.groups).length === 0) throw new LessonNotFound()
  return lesson
}

/**
 * Reads one lesson, with what this person can do to it now. "shownAt" is when the
 * families would see a change made now, and null for at once.
 */
export async function readLesson(id: string, rights: Rights, client: QueryClientContract) {
  const lesson = await find(id, rights, client)
  const year = await SchoolYear.findOrFail(lesson.schoolYearId, { client })
  const rollCall = await RollCall.query({ client }).where('occurrenceId', id).first()
  const counts = await countPupils([id], client)
  const now = schoolTime()
  const isCalled = rollCall !== null
  return {
    lesson: {
      ...describeLesson(lesson),
      version: lesson.version,
      pupilCount: counts.get(id) ?? 0,
      hasBegun: hasBegun(lesson, now),
      isCalled,
      isOuting: lesson.groupAbsenceId !== null,

      /**
       * Kept for the lesson, even when nobody else is told yet
       */
      keptRooms: lesson.rooms.map((room) => ({ id: room.id, name: room.name })).sort(byLabel),
    },
    actions: allowedActions(lesson, {
      grants: grantsOver(rights, lesson.groups),
      isCalled,
      isYearOver: stateOf(year) === 'over',
      now,
    }),
    shownAt: nextMorning()?.toISO() ?? null,
  }
}

const findStaff = (day: string, client: QueryClientContract) =>
  activeOn(StaffRole.query({ client }), day).preload('person')

/**
 * Lists who works at the school without teaching, to choose who takes a meeting or a study period.
 */
export async function listStaff(day: string, client: QueryClientContract) {
  const roles = await findStaff(day, client)
  const people = new Map(roles.map(({ person }) => [person.id, person]))
  return [...people.values()]
    .map((person) => ({
      ...describeName(person),
      roles: roles.filter(({ personId }) => personId === person.id).map(({ role }) => role),
    }))
    .sort(byName)
}

/**
 * Lists the teachers who are free during a lesson, with what they already teach
 * to its pupils. It chooses nobody. What is not taught can also be given by the rest of the staff.
 */
export async function listSubstitutes(id: string, rights: Rights, client: QueryClientContract) {
  const lesson = await find(id, rights, client)
  const { heldOn, startMinute, endMinute, schoolYearId } = lesson
  const groupIds = idsOf(lesson.groups)
  const teachings = await activeOn(Teaching.query({ client }), heldOn)
    .whereHas('course', (course) => course.where({ schoolYearId }))
    .preload('teacher')
    .preload('course', (course) => course.preload('subject').preload('groups'))
  const taught = teachings.flatMap(({ course }) => idsOf(course.groups))
  const days = { from: heldOn, to: heldOn }
  const snapshot = await DaySnapshot.load(schoolYearId, days, client, [...taught, ...groupIds])
  const staff = lesson.subject.isGeneric ? await findStaff(heldOn, client) : []
  const known = [...staff.map(({ person }) => person), ...teachings.map(({ teacher }) => teacher)]
  const people = new Map(known.map((person) => [person.id, person]))
  const own = new Set(idsOf(lesson.teachers))
  const moment = { heldOn, startMinute, endMinute, groupIds: [], roomIds: [] }
  const isFree = (teacherId: string) =>
    snapshot.check({ ...moment, teacherIds: [teacherId] }, [id]).length === 0
  return [...people.values()]
    .filter((person) => !own.has(person.id) && isFree(person.id))
    .map((person) => {
      const given = teachings.filter(({ teacherId }) => teacherId === person.id)
      const shared = given.filter(({ course }) =>
        snapshot.sharesPupils(idsOf(course.groups), groupIds, heldOn)
      )
      const subjects = new Set(shared.map(({ course }) => course.subject.name))
      return {
        ...describeName(person),
        subjectsWithPupils: [...subjects].toSorted((one, other) => one.localeCompare(other, 'fr')),
        teachesSubject: given.some(({ course }) => course.subjectId === lesson.subjectId),
        dayMinutes: snapshot
          .lessonsOn(heldOn)
          .filter(({ teacherIds }) => teacherIds.includes(person.id))
          .reduce((total, one) => total + one.countedMinutes, 0),
      }
    })
    .sort(byName)
}

/**
 * Lists where a lesson could go between two days, the hours where it cannot and why, and the
 * lessons of the same pupils that it could exchange its time with.
 */
export async function listDayPlaces(
  id: string,
  { from, to }: Days,
  rights: Rights,
  client: QueryClientContract
) {
  const lesson = await find(id, rights, client)
  const { schoolYearId } = lesson
  const typical = lesson.lessonId ? await Lesson.findOrFail(lesson.lessonId, { client }) : null
  const groupIds = idsOf(lesson.groups)
  const snapshot = await DaySnapshot.load(schoolYearId, { from, to }, client, groupIds)
  const now = schoolTime()
  const people = { teacherIds: idsOf(lesson.teachers), groupIds }
  const roomIds = idsOf(lesson.rooms)
  const places = []
  const blocked = []
  const candidates = []
  const last = DateTime.fromISO(to, { zone: 'utc' })
  for (
    let date = DateTime.fromISO(from, { zone: 'utc' });
    date <= last;
    date = date.plus({ days: 1 })
  ) {
    const heldOn = date.toISODate()!
    if (!snapshot.isOpen(heldOn)) continue
    for (const { weekday, startMinute } of snapshot.grid.slots) {
      const endMinute = findEnd(snapshot.grid, { weekday, startMinute }, lesson, typical)
      const isSame = heldOn === lesson.heldOn && startMinute === lesson.startMinute
      if (weekday !== date.weekday || endMinute === null || isSame) continue
      const slotCount =
        typical?.slotCount ?? snapshot.grid.countIn({ weekday, startMinute, endMinute })
      if (snapshot.grid.hasForbiddenStart({ weekday, startMinute }, slotCount)) continue
      if (hasBegun({ heldOn, startMinute }, now)) continue
      const next = { heldOn, startMinute, endMinute, ...people }
      const clashes = snapshot.check({ ...next, roomIds: [] }, [id])
      if (clashes.length > 0) {
        blocked.push({ day: heldOn, startMinute, endMinute, clashes })
        continue
      }
      const isRoomFree = snapshot.check({ ...next, roomIds }, [id]).length === 0
      const crossesRecess = snapshot.grid.crossesRecess({ weekday, startMinute, endMinute })
      places.push({ day: heldOn, startMinute, endMinute, isRoomFree, crossesRecess })
    }
    for (const other of snapshot.lessonsOn(heldOn)) {
      const isShared = snapshot.sharesPupils(other.groupIds, groupIds, heldOn)
      const isSameLength =
        other.endMinute - other.startMinute === lesson.endMinute - lesson.startMinute
      if (other.id === id || !isShared || !isSameLength || hasBegun(other, now)) continue
      const { teacherIds, groupIds: otherGroups, roomIds: otherRooms } = other
      const ids = [id, other.id]
      const mine = { ...momentOf(lesson), teacherIds, groupIds: otherGroups, roomIds: otherRooms }
      const there = { heldOn, startMinute: other.startMinute, endMinute: other.endMinute }
      if (snapshot.check({ ...there, ...people, roomIds }, ids).length === 0)
        candidates.push({ mine, ids })
    }
  }
  const own = { from: lesson.heldOn, to: lesson.heldOn }
  const others = candidates.flatMap(({ mine }) => mine.groupIds)
  const home = await DaySnapshot.load(schoolYearId, own, client, others)
  const exchanges = candidates
    .filter(({ mine, ids }) => home.check(mine, ids).length === 0)
    .map(({ ids }) => ids[1])
  const found = await withDetails(Occurrence.query({ client }).whereIn('id', exchanges))
  return {
    places,
    blocked,
    exchanges: found
      .filter(({ groups }) => grantsOver(rights, groups).length > 0)
      .map((one) => ({ ...describeLesson(one), version: one.version })),
  }
}

/**
 * Lists every lesson of a day that this person can change, to choose several of them.
 */
export async function listDayLessons(day: string, rights: Rights, client: QueryClientContract) {
  const rows = await withDetails(Occurrence.query({ client }).where('heldOn', day))
  const reached = rows.filter(({ groups }) => grantsOver(rights, groups).length > 0)
  const calls = await RollCall.query({ client }).whereIn('occurrenceId', idsOf(reached))
  const called = new Set(calls.map(({ occurrenceId }) => occurrenceId))
  const now = schoolTime()
  return reached.map((one) => ({
    ...describeLesson(one),
    version: one.version,
    hasBegun: hasBegun(one, now),
    isCalled: called.has(one.id),
  }))
}

/**
 * Lists the lessons at the same time whose pupils could come to this one.
 */
export async function listNeighbours(id: string, rights: Rights, client: QueryClientContract) {
  const lesson = await find(id, rights, client)
  const others = await listDayLessons(lesson.heldOn, rights, client)
  return others.filter(
    (one) =>
      one.id !== id &&
      !one.isCancelled &&
      !one.isCalled &&
      !one.isExtra &&
      one.startMinute < lesson.endMinute &&
      lesson.startMinute < one.endMinute
  )
}

/**
 * Tells what an extra lesson would meet: who or what is taken, the lessons of its pupils that it
 * could replace, and the free rooms.
 */
export async function checkExtra(
  { day, startMinute, endMinute, groupIds, teacherIds }: ExtraMoment,
  rights: Rights,
  client: QueryClientContract
) {
  const groups = await Group.query({ client }).whereIn('id', groupIds)
  if (groups.length < groupIds.length || grantsOver(rights, groups).length === 0)
    throw new LessonNotFound()
  const { schoolYearId } = groups[0]
  const snapshot = await DaySnapshot.load(schoolYearId, { from: day, to: day }, client, groupIds)
  const moment = { heldOn: day, startMinute, endMinute }
  const isMet = (one: HeldOccurrence) => one.startMinute < endMinute && startMinute < one.endMinute
  const met = snapshot
    .lessonsOn(day)
    .filter((one) => isMet(one) && snapshot.sharesPupils(groupIds, one.groupIds, day))
  const reached = await listDayLessons(day, rights, client)
  const replaceable = reached.filter((one) => !one.isCalled && met.some(({ id }) => id === one.id))
  const ids = met.map(({ id }) => id)
  const rooms = await Room.query({ client }).where('isActive', true)
  const nobody = { teacherIds: [], groupIds: [], roomIds: [] }
  return {
    isOpen: snapshot.isOpen(day),
    clashes: snapshot.check({ ...moment, ...nobody, groupIds, teacherIds }, ids),
    canReplace: replaceable.length === met.length,
    lessons: replaceable,
    rooms: rooms
      .filter(({ id }) => snapshot.check({ ...moment, ...nobody, roomIds: [id] }, ids).length === 0)
      .map(({ id, name, capacity }) => ({ id, name, capacity }))
      .sort(byLabel),
  }
}

/**
 * Lists the rooms that are free at the time of a lesson, or at another one. Every
 * room has the right type for a lesson that asks for none.
 */
export async function listFreeRooms(
  id: string,
  place: { day: string; startMinute: number } | null,
  rights: Rights,
  client: QueryClientContract
) {
  const lesson = await find(id, rights, client)
  const heldOn = place?.day ?? lesson.heldOn
  const snapshot = await DaySnapshot.load(lesson.schoolYearId, { from: heldOn, to: heldOn }, client)
  const startMinute = place?.startMinute ?? lesson.startMinute
  const length = lesson.endMinute - lesson.startMinute
  const moment = { heldOn, startMinute, endMinute: startMinute + length }
  const typical = lesson.lessonId ? await Lesson.findOrFail(lesson.lessonId, { client }) : null
  const roomTypeId = typical?.roomTypeId ?? null
  const rooms = await Room.query({ client }).where('isActive', true).preload('types')
  return rooms
    .filter((room) => {
      const candidate = { ...moment, teacherIds: [], groupIds: [], roomIds: [room.id] }
      return snapshot.check(candidate, [id]).length === 0
    })
    .map(({ id: roomId, name, capacity, types }) => ({
      id: roomId,
      name,
      capacity,
      hasRightType: roomTypeId === null || types.some((type) => type.id === roomTypeId),
    }))
    .sort(byLabel)
}
