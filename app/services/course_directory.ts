import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import { StructureNotFound } from '#exceptions/structure_exceptions'
import Course from '#models/course'
import { byLabel, byName, describeName } from '#services/names'

type CourseQuery = ModelQueryBuilderContract<typeof Course, Course>

function describe(course: Course) {
  const { id, subject, weeklyMinutes, sharesHours, version, groups, teachings } = course
  return {
    id,
    subject: {
      id: subject.id,
      name: subject.name,
      shortName: subject.shortName,
      colour: subject.colour,
    },
    weeklyMinutes,
    sharesHours,
    version,
    groups: groups
      .map((group) => ({ id: group.id, kind: group.kind, name: group.name }))
      .sort(byLabel),
    teachers: teachings
      .map(({ id: teachingId, teacher, startsOn, endsOn, weeklyMinutes: ownMinutes }) => ({
        id: teachingId,
        teacher: describeName(teacher),
        startsOn,
        endsOn,
        weeklyMinutes: ownMinutes,
      }))
      .sort((a, b) => a.startsOn.localeCompare(b.startsOn) || byName(a.teacher, b.teacher)),
  }
}

/**
 * Describes courses, sorted by subject, with everybody who teaches or taught
 * them.
 */
export async function listCourses(query: CourseQuery) {
  const courses = await query
    .preload('subject')
    .preload('groups')
    .preload('teachings', (teaching) => teaching.preload('teacher'))
  return courses.map(describe).sort((a, b) => byLabel(a.subject, b.subject))
}

/**
 * Reads one course, with who made the last change.
 */
export async function readCourse(id: string) {
  const [course] = await listCourses(Course.query().where({ id }))
  if (!course) throw new StructureNotFound()
  const { author } = await Course.query().where({ id }).preload('author').firstOrFail()
  return { ...course, changedBy: author ? describeName(author) : null }
}
