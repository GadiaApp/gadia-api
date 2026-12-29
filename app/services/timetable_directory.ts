import { StructureNotFound } from '#exceptions/structure_exceptions'
import Course from '#models/course'
import Lesson from '#models/lesson'
import LessonLink from '#models/lesson_link'
import SchoolYear from '#models/school_year'
import Timetable from '#models/timetable'
import { listCourses } from '#services/course_directory'
import { describeName } from '#services/names'

const idsOf = (rows: { id: string }[]) => rows.map(({ id }) => id).sort()

const describeTimetable = (timetable: Timetable) => ({
  id: timetable.id,
  name: timetable.name,
  startsOn: timetable.startsOn,
  endsOn: timetable.endsOn,
  state: timetable.state,
  version: timetable.version,
})

/**
 * "teacherIds" and "groupIds" are null when the lesson follows its course.
 */
const describeLesson = (lesson: Lesson) => ({
  id: lesson.id,
  courseId: lesson.courseId,
  slotCount: lesson.slotCount,
  countedMinutes: lesson.countedMinutes,
  weeks: lesson.weeks,
  roomTypeId: lesson.roomTypeId,
  canCrossRecess: lesson.canCrossRecess,
  needsRoom: lesson.needsRoom,
  isRoomPending: lesson.isRoomPending,
  weekday: lesson.weekday,
  startMinute: lesson.startMinute,
  endMinute: lesson.endMinute,
  placedWeek: lesson.placedWeek,
  isLocked: lesson.isLocked,
  version: lesson.version,
  teacherIds: lesson.hasOwnTeachers ? idsOf(lesson.teachers) : null,
  groupIds: lesson.hasOwnGroups ? idsOf(lesson.groups) : null,
  roomIds: idsOf(lesson.rooms),
})

/**
 * A lesson every other week is worth half of one every week.
 */
export const weeklyMinutesOf = ({
  countedMinutes,
  weeks,
}: Pick<Lesson, 'countedMinutes' | 'weeks'>) =>
  weeks === 'all' ? countedMinutes : countedMinutes / 2

/**
 * Lists the timetables of a year, by their first day.
 */
export async function listTimetables(schoolYearId: string) {
  if (!(await SchoolYear.find(schoolYearId))) throw new StructureNotFound()
  const timetables = await Timetable.query()
    .where({ schoolYearId })
    .withCount('lessons', (lessons) => lessons.as('lessonCount'))
    .withCount('lessons', (lessons) => lessons.whereNull('weekday').as('unplacedCount'))
    .preload('publisher')
    .orderBy('startsOn')
    .orderBy('name')
  return timetables.map((timetable) => ({
    ...describeTimetable(timetable),
    publishedAt: timetable.publishedAt?.toISO() ?? null,
    publishedBy: timetable.publisher && describeName(timetable.publisher),
    lessonCount: Number(timetable.$extras.lessonCount),
    unplacedCount: Number(timetable.$extras.unplacedCount),
  }))
}

/**
 * Reads the lessons of a timetable with all the courses of its year.
 * "remainingMinutes" is what is left to share out: below zero, there is too
 * much, and null when the course has no duration.
 */
export async function readLessons(id: string) {
  const timetable = await Timetable.find(id)
  if (!timetable) throw new StructureNotFound()
  const lessons = await Lesson.query()
    .where('timetableId', id)
    .preload('teachers')
    .preload('groups')
    .preload('rooms')
    .orderBy('courseId')
    .orderBy('id')
  const shared = new Map<string, number>()
  for (const lesson of lessons) {
    const former = shared.get(lesson.courseId) ?? 0
    shared.set(lesson.courseId, former + weeklyMinutesOf(lesson))
  }
  const { schoolYearId } = timetable
  const links = await LessonLink.query()
    .where('timetableId', id)
    .preload('lessons', (members) => members.orderBy('pivot_rank'))
    .orderBy('id')
  const courses = await listCourses(Course.query().where({ schoolYearId }))
  return {
    timetable: describeTimetable(timetable),
    lessons: lessons.map(describeLesson),
    links: links.map((link) => ({
      id: link.id,
      kind: link.kind,
      isRequired: link.isRequired,
      lessonIds: link.lessons.map((lesson) => lesson.id),
    })),
    courses: courses.map(
      ({ id: courseId, subject, groups, teachers, weeklyMinutes, sharesHours }) => ({
        id: courseId,
        subject,
        groups,
        teachers,
        weeklyMinutes,
        sharesHours,
        remainingMinutes:
          weeklyMinutes === null ? null : weeklyMinutes - (shared.get(courseId) ?? 0),
      })
    ),
  }
}
