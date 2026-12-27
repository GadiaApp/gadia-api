import Course from '#models/course'
import Group from '#models/group'
import LoadLimit from '#models/load_limit'
import Person from '#models/person'
import Unavailability from '#models/unavailability'
import { listCourses } from '#services/course_directory'
import { byLabel, byName, describeName } from '#services/names'

/**
 * Lists whom the constraints of a year can be about. Those who no longer have a
 * course stay as long as they have constraints, so that these can be removed.
 */
export async function listRuleTargets(schoolYearId: string) {
  const courses = await listCourses(Course.query().where({ schoolYearId }))
  const subjects = new Map<string, Set<string>>()
  for (const { subject, teachers } of courses)
    for (const { teacher } of teachers)
      subjects.set(teacher.id, (subjects.get(teacher.id) ?? new Set()).add(subject.name))

  const hours = await Unavailability.query().where({ schoolYearId }).whereNotNull('teacherId')
  const limits = await LoadLimit.query().where({ schoolYearId }).whereNotNull('teacherId')
  const ruled = [...hours, ...limits].map(({ teacherId }) => teacherId!)
  const people = await Person.query().whereIn('id', [...subjects.keys(), ...ruled])
  const groups = await Group.query().where({ schoolYearId })
  return {
    teachers: people
      .map((person) => ({
        ...describeName(person),
        subjects: [...(subjects.get(person.id) ?? [])],
        hasCourse: subjects.has(person.id),
      }))
      .sort(byName),
    groups: groups.map(({ id, kind, name }) => ({ id, kind, name })).sort(byLabel),
  }
}
