import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import { StructureNotFound, TeacherRefused } from '#exceptions/structure_exceptions'
import Person from '#models/person'
import Subject from '#models/subject'
import type { Rights } from '#services/rights_service'
import { lockRow } from '#services/structure_change'
import { describeTeachers, keepTeachers } from '#services/teacher_choice'

/**
 * Those who can be chosen among the teachers of a subject. Somebody who has
 * become a pupil or a guardian since then is left out.
 */
const teachersOf = (subjectId: string, rights: Rights, client?: TransactionClientContract) =>
  keepTeachers(
    Person.query({ client }).whereHas('subjects', (subject) =>
      subject.where('subjects.id', subjectId)
    ),
    rights
  )

export async function listSubjectTeachers(subjectId: string, rights: Rights) {
  if (!(await Subject.find(subjectId))) throw new StructureNotFound()
  return describeTeachers(await teachersOf(subjectId, rights), rights)
}

/**
 * Everybody who can be chosen among the teachers of a subject, once each, with
 * all their subjects.
 */
export async function listTeachersOfSubjects(rights: Rights) {
  const people = await keepTeachers(
    Person.query().whereHas('subjects', () => {}),
    rights
  ).preload('subjects')
  const subjectIds = new Map(
    people.map((person) => [person.id, person.subjects.map(({ id }) => id)])
  )
  const { teachers, grants } = await describeTeachers(people, rights)
  return {
    teachers: teachers.map((teacher) => ({
      ...teacher,
      subjectIds: subjectIds.get(teacher.id) ?? [],
    })),
    grants,
  }
}

/**
 * Adds teachers to a subject, and leaves those who are already there.
 */
export async function addSubjectTeachers(
  subjectId: string,
  teacherIds: string[],
  trx: TransactionClientContract
) {
  if (teacherIds.length === 0) return
  const rows = teacherIds.map((id) => ({ subject_id: subjectId, teacher_id: id }))
  await trx.knexQuery().table('subject_teachers').insert(rows).onConflict().ignore()
}

/**
 * Replaces the teachers of a subject that the reader sees. Their courses do not
 * change.
 */
export async function chooseSubjectTeachers(
  subjectId: string,
  teacherIds: string[],
  rights: Rights,
  trx: TransactionClientContract
) {
  await lockRow(Subject, subjectId, trx)
  const shown = await teachersOf(subjectId, rights, trx)
  const known = new Set(shown.map(({ id }) => id))
  const added = teacherIds.filter((id) => !known.has(id))
  const allowed = await keepTeachers(Person.query({ client: trx }).whereIn('id', added), rights)
  if (allowed.length < added.length) throw new TeacherRefused()

  const removed = [...known].filter((id) => !teacherIds.includes(id))
  await trx
    .from('subject_teachers')
    .where('subject_id', subjectId)
    .whereIn('teacher_id', removed)
    .delete()
  await addSubjectTeachers(subjectId, added, trx)
}
