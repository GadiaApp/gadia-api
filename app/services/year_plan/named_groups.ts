import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { NameTaken } from '#exceptions/structure_exceptions'
import Course from '#models/course'
import Enrolment from '#models/enrolment'
import Group from '#models/group'
import type CourseManager from '#services/course_manager'
import type EnrolmentManager from '#services/enrolment_manager'
import { MOST_LETTERS } from '#services/year_plan/elective_groups'

/**
 * What to do with a group of the same name that has pupils: put the others in it too, or give
 * another name to the new one
 */
export const TAKEN_ANSWERS = ['join', 'rename'] as const

export type TakenAnswer = (typeof TAKEN_ANSWERS)[number]

interface NewGroup {
  schoolYearId: string
  levelId: string
  name: string
}

/**
 * The first one is what the screens announce. The others are for a school that did it before.
 */
const OTHER_ENDS = [' bis', ...Array.from({ length: 8 }, (_, rank) => ` bis ${rank + 2}`)]

/**
 * Finds an empty group of this name, as after the copy of a year, or creates it.
 */
export async function openNamedGroup(
  values: NewGroup,
  answer: TakenAnswer | undefined,
  trx: TransactionClientContract
) {
  const { schoolYearId, name } = values
  const find = (wanted: string) =>
    Group.query({ client: trx })
      .where({ schoolYearId, kind: 'group' })
      .whereRaw('lower(name) = lower(?)', [wanted])
      .withCount('enrolments')
      .first()
  const create = (wanted: string) =>
    Group.create({ ...values, name: wanted, kind: 'group' }, { client: trx })

  const known = await find(name)
  if (!known) return create(name)
  const isEmpty = Number(known.$extras.enrolments_count) === 0
  if (isEmpty || answer === 'join') return known
  if (answer !== 'rename') throw new NameTaken()
  for (const end of OTHER_ENDS) {
    const other = `${name.slice(0, MOST_LETTERS - end.length)}${end}`
    if (!(await find(other))) return create(other)
  }
  throw new NameTaken()
}

/**
 * Puts in a group the pupils who are not in it yet.
 */
export async function joinGroup(
  groupId: string,
  pupilIds: string[],
  enrolments: EnrolmentManager,
  trx: TransactionClientContract
) {
  const present = await Enrolment.query({ client: trx }).where({ groupId })
  const known = new Set(present.map(({ pupilId }) => pupilId))
  const arriving = pupilIds.filter((one) => !known.has(one))
  if (arriving.length > 0) await enrolments.enrol(groupId, arriving)
}

/**
 * Creates the course of a subject in a group, without a teacher, unless it exists.
 */
export async function openCourse(
  schoolYearId: string,
  groupId: string,
  subjectId: string,
  courses: CourseManager,
  trx: TransactionClientContract
) {
  const known = await Course.query({ client: trx })
    .where({ subjectId })
    .whereHas('groups', (one) => one.where('groups.id', groupId))
    .first()
  const course = { subjectId, groupIds: [groupId], weeklyMinutes: null, teachers: [] }
  if (!known) await courses.create(schoolYearId, course)
}
