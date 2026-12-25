import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import Enrolment from '#models/enrolment'
import Guardianship from '#models/guardianship'
import Person from '#models/person'
import Teaching from '#models/teaching'
import db from '@adonisjs/lucid/services/db'
import { activeOn } from '#services/calendar'
import { matchShownNames } from '#services/name_search'
import { byLabel, byName, describeName } from '#services/names'
import type { Rights } from '#services/rights_service'
import { workersAmong } from '#services/role_service'

const MAX_TEACHERS = 50

/**
 * Why it is unusual to choose somebody who does not work here
 */
export type Origin = 'former_pupil' | 'guardian'

type PeopleQuery = ModelQueryBuilderContract<typeof Person, Person>

/**
 * Keeps those who can be chosen to teach: whoever has worked here, newcomers
 * without any link, and the families that the reader already manages. A pupil of
 * this year or the next is never one of them.
 */
export function keepTeachers(query: PeopleQuery, rights: Rights) {
  return query
    .whereDoesntHave('enrolments', (link) =>
      link.where((open) => open.whereNull('endsOn').orWhere('endsOn', '>=', rights.day))
    )
    .where((either) => {
      either.whereHas('staffRoles', () => {})
      either.orWhereHas('teachings', () => {})
      either.orWhere((newcomer) =>
        newcomer.whereDoesntHave('enrolments', () => {}).whereDoesntHave('wards', () => {})
      )
      either.orWhere(rights.pupils('family_account.manage'))
      either.orWhereHas('wards', (link) =>
        link.where(rights.pupils('family_account.manage', 'pupil_id'))
      )
    })
}

/**
 * Finds who can be chosen, by name.
 */
export async function searchTeachers(rights: Rights, typed = '') {
  const query = keepTeachers(Person.query(), rights)
  matchShownNames(query, typed)
  const people = await query.orderBy('lastName').orderBy('firstName').limit(MAX_TEACHERS)
  return describeTeachers(people, rights)
}

/**
 * Tells who was a pupil or has a child here, so that nobody is chosen by
 * mistake. Only says what the reader already manages.
 */
async function findOrigins(ids: string[], rights: Rights) {
  const action = 'family_account.manage'
  const guardians = await Guardianship.query()
    .whereIn('guardianId', ids)
    .where(rights.pupils(action, 'pupil_id'))
  const pupils = await Enrolment.query()
    .whereIn('pupilId', ids)
    .where(rights.pupils(action, 'pupil_id'))
  return new Map<string, Origin>([
    ...guardians.map(({ guardianId }) => [guardianId, 'guardian'] as const),
    ...pupils.map(({ pupilId }) => [pupilId, 'former_pupil'] as const),
  ])
}

/**
 * Tells what people teach today. Someone new gets another password once chosen.
 * Also returns the rights that show these people.
 */
export async function describeTeachers(people: Person[], rights: Rights) {
  const ids = people.map(({ id }) => id)
  const workers = await workersAmong(ids, rights.day, db.connection())
  const teachings = await activeOn(Teaching.query().whereIn('teacherId', ids), rights.day)
    .whereHas('course', (course) =>
      course.whereHas('schoolYear', (year) =>
        year.where('startsOn', '<=', rights.day).where('endsOn', '>=', rights.day)
      )
    )
    .preload('course', (course) => course.preload('subject'))
  const newcomers = ids.filter((id) => !workers.has(id))
  const origins = await findOrigins(newcomers, rights)
  const wards = await Guardianship.query().whereIn('guardianId', newcomers)
  const wardIds = wards.map(({ pupilId }) => pupilId)
  const teachers = people
    .map((person) => {
      const own = teachings.filter(({ teacherId }) => teacherId === person.id)
      const subjects = new Map(own.map(({ course }) => [course.subjectId, course.subject]))
      return {
        ...describeName(person),
        subjects: [...subjects.values()].sort(byLabel).map(({ name }) => name),
        isNew: !workers.has(person.id),
        origin: origins.get(person.id) ?? null,
      }
    })
    .sort(byName)
  const grants = [
    ...rights.of('class.manage'),
    ...(await rights.explainAll('family_account.manage', wardIds)),
  ]
  return { teachers, grants }
}
