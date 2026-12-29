import db from '@adonisjs/lucid/services/db'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import { StructureNotFound } from '#exceptions/structure_exceptions'
import DaySlot from '#models/day_slot'
import LessonLink from '#models/lesson_link'
import Lesson, { type LessonWeeks } from '#models/lesson'
import LoadLimit from '#models/load_limit'
import LunchRule from '#models/lunch_rule'
import Room from '#models/room'
import SchoolYear from '#models/school_year'
import SiteTravel from '#models/site_travel'
import SubjectGap from '#models/subject_gap'
import SubjectLimit from '#models/subject_limit'
import Timetable from '#models/timetable'
import Unavailability from '#models/unavailability'
import { type DatedLink, type LessonPeople, listActors } from '#services/week_board/actors'
import WeekBoard from '#services/week_board/board'
import type {
  BoardData,
  BoardLesson,
  BoardRoom,
  Link,
  Rules,
  WeekBits,
} from '#services/week_board/types'

const BITS: Record<LessonWeeks, WeekBits> = { all: 3, a: 1, b: 2, either: 3 }

const describePlacement = (lesson: Lesson) =>
  lesson.weekday === null
    ? null
    : {
        weekday: lesson.weekday,
        startMinute: lesson.startMinute!,
        endMinute: lesson.endMinute!,
        weeks: BITS[lesson.placedWeek ?? lesson.weeks],
      }

/**
 * Reads the constraints of a year in the form that the board expects.
 */
export async function loadRules(schoolYearId: string, client: QueryClientContract): Promise<Rules> {
  const unavailabilities = await Unavailability.query({ client }).where({ schoolYearId })
  const limits = await LoadLimit.query({ client }).where({ schoolYearId })
  const subjectLimits = await SubjectLimit.query({ client }).where({ schoolYearId })
  const gaps = await SubjectGap.query({ client }).where({ schoolYearId })
  const lunch = await LunchRule.query({ client }).where({ schoolYearId }).first()
  const travels = await SiteTravel.query({ client })
  const { protectsRecess } = await SchoolYear.findOrFail(schoolYearId, { client })
  return {
    unavailabilities: unavailabilities.map((hours) => ({
      targetId: (hours.teacherId ?? hours.groupId ?? hours.roomId)!,
      weekday: hours.weekday,
      startMinute: hours.startMinute,
      endMinute: hours.endMinute,
      weeks: BITS[hours.weeks],
      isRequired: hours.isRequired,
    })),
    limits: limits.map(({ audience, teacherId, groupId, kind, value, isRequired }) => ({
      audience,
      targetId: teacherId ?? groupId,
      kind,
      value,
      isRequired,
    })),
    subjectLimits: subjectLimits.map(
      ({ subjectId, groupId, dayLessons, dayMinutes, isRequired }) => ({
        subjectId,
        groupId,
        dayLessons,
        dayMinutes,
        isRequired,
      })
    ),
    gaps: gaps.map(({ subjectId, otherSubjectId, kind, isRequired }) => ({
      subjectId,
      otherSubjectId,
      kind,
      isRequired,
    })),
    lunch: lunch && {
      startMinute: lunch.startMinute,
      endMinute: lunch.endMinute,
      freeMinutes: lunch.freeMinutes,
      isRequired: lunch.isRequired,
    },
    protectsRecess,
    travels,
  }
}

async function loadLinks(timetableId: string, client: QueryClientContract): Promise<Link[]> {
  const links = await LessonLink.query({ client })
    .where({ timetableId })
    .preload('lessons', (lessons) => lessons.orderBy('pivot_rank'))
  return links.map(({ id, kind, isRequired, lessons }) => ({
    id,
    kind,
    isRequired,
    lessonIds: lessons.map((lesson) => lesson.id),
  }))
}

type YearPeriod = Pick<Timetable, 'schoolYearId' | 'startsOn' | 'endsOn'>

/**
 * Reads what is true at some moment of the timetable. The days are read as
 * texts, which compare like dates.
 */
async function loadDated(sql: string, period: YearPeriod, client: QueryClientContract) {
  const { schoolYearId, startsOn, endsOn } = period
  const { rows } = await client.rawQuery(sql, [schoolYearId, endsOn, startsOn])
  return rows as DatedLink[]
}

const ENROLMENTS = `
  select e.pupil_id as "ownerId", e.group_id as "linkedId",
    e.starts_on::text as "startsOn", e.ends_on::text as "endsOn"
  from enrolments e join groups g on g.id = e.group_id where g.school_year_id = ?
    and e.starts_on <= ? and (e.ends_on is null or e.ends_on >= ?)`

const TEACHINGS = `
  select t.teacher_id as "ownerId", t.course_id as "linkedId",
    t.starts_on::text as "startsOn", t.ends_on::text as "endsOn"
  from teachings t join courses c on c.id = t.course_id where c.school_year_id = ?
    and t.starts_on <= ? and (t.ends_on is null or t.ends_on >= ?)`

export const loadEnrolments = (period: YearPeriod, client: QueryClientContract) =>
  loadDated(ENROLMENTS, period, client)

/**
 * A timetable as it is read, before anybody looks for what is wrong in it
 */
export interface Draft {
  timetable: Timetable
  data: BoardData

  /**
   * One for each lesson of the board, in the same order
   */
  people: LessonPeople[]
  enrolments: DatedLink[]
  teachings: DatedLink[]
}

/**
 * Reads the rooms with what they are for. Those that are out of use are left out,
 * unless a lesson still has one.
 */
export async function loadRooms(
  used: Set<string>,
  client: QueryClientContract
): Promise<BoardRoom[]> {
  const rooms = await Room.query({ client }).preload('types').orderBy('name')
  return rooms
    .filter(({ id, isActive }) => isActive || used.has(id))
    .map(({ id, siteId, types }) => ({ id, siteId, typeIds: types.map((type) => type.id) }))
}

/**
 * Reads a timetable with everything that decides where its lessons can go.
 */
export async function loadDraft(
  timetableId: string,
  client: QueryClientContract = db.connection()
): Promise<Draft> {
  const timetable = await Timetable.find(timetableId, { client })
  if (!timetable) throw new StructureNotFound()
  const { schoolYearId } = timetable
  const rows = await Lesson.query({ client })
    .where({ timetableId })
    .preload('course', (course) => course.preload('groups'))
    .preload('teachers')
    .preload('groups')
    .preload('rooms')
    .orderBy('id')
  const people = rows.map((lesson) => ({
    id: lesson.id,
    courseId: lesson.courseId,
    groupIds: (lesson.hasOwnGroups ? lesson.groups : lesson.course.groups).map(({ id }) => id),
    roomIds: lesson.rooms.map(({ id }) => id),
    teacherIds: lesson.hasOwnTeachers ? lesson.teachers.map(({ id }) => id) : null,
  }))
  const enrolments = await loadEnrolments(timetable, client)
  const teachings = await loadDated(TEACHINGS, timetable, client)
  const taught = new Set(teachings.map(({ linkedId, ownerId }) => `${linkedId} ${ownerId}`))
  const lessons = rows.map((lesson, index): BoardLesson => ({
    id: lesson.id,
    subjectId: lesson.course.subjectId,
    slotCount: lesson.slotCount,
    countedMinutes: lesson.countedMinutes,
    roomTypeId: lesson.roomTypeId,
    canCrossRecess: lesson.canCrossRecess,
    needsRoom: lesson.needsRoom,
    roomIds: people[index].roomIds,
    goneTeacherIds: (people[index].teacherIds ?? []).filter(
      (teacherId) => !taught.has(`${lesson.courseId} ${teacherId}`)
    ),
    isLocked: lesson.isLocked,
    placement: describePlacement(lesson),
    canChooseWeek: lesson.weeks === 'either',
    weeks: BITS[lesson.weeks],
  }))
  const used = new Set(lessons.flatMap(({ roomIds }) => roomIds))
  const data: BoardData = {
    slots: await DaySlot.query({ client }).where({ schoolYearId }),
    lessons,
    actors: listActors(timetable, people, { enrolments, teachings }),
    rooms: await loadRooms(used, client),
    rules: await loadRules(schoolYearId, client),
    links: await loadLinks(timetableId, client),
  }
  return { timetable, data, people, enrolments, teachings }
}

export async function loadBoard(timetableId: string, client?: QueryClientContract) {
  const { timetable, data } = await loadDraft(timetableId, client)
  return { board: new WeekBoard(data), timetable }
}
