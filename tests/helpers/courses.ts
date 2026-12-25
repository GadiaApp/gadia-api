import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Course from '#models/course'
import Group from '#models/group'
import Subject from '#models/subject'
import Teaching from '#models/teaching'

type Client = TransactionClientContract

interface TeachingInput {
  teacherId: string
  groupId: string
  subject: string
  startsOn: string
  endsOn?: string | null
}

export async function findSubject(name: string, client?: Client) {
  const found = await Subject.query({ client }).where({ name }).first()
  return found ?? Subject.create({ name, shortName: name.slice(0, 20), colour: 1 }, { client })
}

/**
 * Finds the course of a subject in a group, or creates it.
 */
export async function findCourse(groupId: string, name: string, client?: Client) {
  const subject = await findSubject(name, client)
  const found = await Course.query({ client })
    .where({ subjectId: subject.id })
    .whereHas('groups', (group) => group.where('groups.id', groupId))
    .first()
  if (found) return found

  const { schoolYearId } = await Group.findOrFail(groupId, { client })
  const course = await Course.create({ schoolYearId, subjectId: subject.id }, { client })
  await course.related('groups').attach({ [groupId]: { school_year_id: schoolYearId } }, client)
  return course
}

/**
 * Gives a subject of a group to a teacher
 */
export async function createTeaching(
  { groupId, subject, ...link }: TeachingInput,
  client?: Client
) {
  const { id: courseId } = await findCourse(groupId, subject, client)
  return Teaching.create({ ...link, courseId }, { client })
}
