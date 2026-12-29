import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import Lesson from '#models/lesson'
import SchoolYear from '#models/school_year'
import type Timetable from '#models/timetable'
import WeekKind from '#models/week_kind'
import type {
  Calendar,
  HeldOccurrence,
  SchoolTime,
  StoredOccurrence,
  TypicalLesson,
  Version,
} from '#services/occurrences/plan'

export async function loadCalendar(
  schoolYearId: string,
  client: QueryClientContract
): Promise<Calendar> {
  const year = await SchoolYear.query({ client })
    .where('id', schoolYearId)
    .preload('closures')
    .firstOrFail()
  const kinds = await WeekKind.query({ client }).where({ schoolYearId })
  return {
    closures: year.closures,
    letters: new Map(kinds.map(({ monday, kind }) => [monday, kind])),
  }
}

/**
 * Reads the placed lessons of timetables. A lesson with its own teachers only
 * keeps those who have the course on the day.
 */
export async function loadVersions(
  timetables: Pick<Timetable, 'id' | 'startsOn' | 'endsOn'>[],
  client: QueryClientContract,
  courseIds?: string[]
): Promise<Version[]> {
  const query = Lesson.query({ client })
    .whereIn(
      'timetableId',
      timetables.map(({ id }) => id)
    )
    .whereNotNull('weekday')
    .preload('course', (course) => course.preload('groups').preload('teachings'))
    .preload('teachers')
    .preload('groups')
    .preload('rooms')
    .orderBy('id')
  if (courseIds) query.whereIn('courseId', courseIds)
  const lessons = await query
  return timetables.map(({ id, startsOn, endsOn }) => ({
    startsOn,
    endsOn,
    lessons: lessons.filter(({ timetableId }) => timetableId === id).map(describe),
  }))
}

function describe(lesson: Lesson): TypicalLesson {
  const { course, weeks } = lesson
  const own = lesson.hasOwnTeachers ? new Set(lesson.teachers.map(({ id }) => id)) : null
  const teachings = course.teachings.filter(({ teacherId }) => own?.has(teacherId) ?? true)
  const groups = lesson.hasOwnGroups ? lesson.groups : course.groups
  return {
    id: lesson.id,
    originId: lesson.originId,
    timetableId: lesson.timetableId,
    courseId: lesson.courseId,
    subjectId: course.subjectId,
    countedMinutes: lesson.countedMinutes,
    weekday: lesson.weekday!,
    startMinute: lesson.startMinute!,
    endMinute: lesson.endMinute!,
    week: lesson.placedWeek ?? (weeks === 'a' || weeks === 'b' ? weeks : null),
    isRoomPending: lesson.isRoomPending,
    groupIds: groups.map(({ id }) => id),
    roomIds: lesson.rooms.map(({ id }) => id),
    teachersOn: (day) => [
      ...new Set(
        teachings
          .filter(({ startsOn, endsOn }) => startsOn <= day && (endsOn === null || endsOn >= day))
          .map(({ teacherId }) => teacherId)
      ),
    ],
  }
}

const COLUMNS = `
  select o.id, o.version, o.timetable_id as "timetableId", o.lesson_id as "lessonId",
    o.origin_id as "originId", o.course_id as "courseId", o.subject_id as "subjectId",
    o.counted_minutes as "countedMinutes",
    o.planned_on::text as "plannedOn", o.planned_start_minute as "plannedStartMinute",
    o.planned_end_minute as "plannedEndMinute", o.held_on::text as "heldOn",
    o.start_minute as "startMinute", o.end_minute as "endMinute",
    o.is_cancelled as "isCancelled", o.is_moved as "isMoved",
    o.has_own_teachers as "hasOwnTeachers", o.has_own_groups as "hasOwnGroups",
    o.has_own_rooms as "hasOwnRooms", o.is_room_pending as "isRoomPending",
    o.replaced_by_id as "replacedById", o.is_extra as "isExtra",
    array(select teacher_id::text from occurrence_teachers t where t.occurrence_id = o.id) as "teacherIds",
    array(select teacher_id::text from occurrence_replaced_teachers t
      where t.occurrence_id = o.id) as "replacedTeacherIds",
    array(select group_id::text from occurrence_groups g where g.occurrence_id = o.id) as "groupIds",
    array(select room_id::text from occurrence_rooms r where r.occurrence_id = o.id) as "roomIds"
  from occurrences o`

const STORED = `${COLUMNS}
  where o.school_year_id = :year and not o.is_extra
    and (o.held_on >= :day or o.planned_on >= :day)
    and (:every or o.course_id = any(:courses))
  order by o.id`

/**
 * Reads the real lessons of a year from today, and those that were moved from
 * or to a day to come. The extra ones follow no timetable: they are left out.
 */
export async function loadStored(
  schoolYearId: string,
  { day }: SchoolTime,
  client: QueryClientContract,
  courseIds?: string[]
): Promise<StoredOccurrence[]> {
  const courses: any = courseIds ?? []
  const { rows } = await client.rawQuery(STORED, {
    year: schoolYearId,
    day,
    every: courseIds === undefined,
    courses,
  })
  return rows
}

export interface ExtraOccurrence extends HeldOccurrence {
  /**
   * Its title, or its subject
   */
  name: string
}

const EXTRAS = `
  select e.*, coalesce(x.title, s.name) as name
  from (${COLUMNS}
    where o.school_year_id = :year and o.is_extra and not o.is_cancelled and o.held_on >= :day) e
    join occurrences x on x.id = e.id join subjects s on s.id = x.subject_id
  order by e."heldOn", e."startMinute", e.id`

/**
 * Reads the extra lessons from a day: no timetable has them.
 */
export async function loadExtras(
  schoolYearId: string,
  day: string,
  client: QueryClientContract
): Promise<ExtraOccurrence[]> {
  const { rows } = await client.rawQuery(EXTRAS, { year: schoolYearId, day })
  return rows
}

const HELD = `${COLUMNS}
  where o.school_year_id = :year and o.held_on between :from and :to and not o.is_cancelled
  order by o.held_on, o.start_minute, o.id`

/**
 * Reads the lessons that take place between two days, both included.
 */
export async function loadHeld(
  schoolYearId: string,
  { from, to }: { from: string; to: string },
  client: QueryClientContract
): Promise<HeldOccurrence[]> {
  const { rows } = await client.rawQuery(HELD, { year: schoolYearId, from, to })
  return rows
}
