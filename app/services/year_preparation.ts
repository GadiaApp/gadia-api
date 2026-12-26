import db from '@adonisjs/lucid/services/db'
import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import type { Action } from '#contracts/rights'
import { StructureNotFound } from '#exceptions/structure_exceptions'
import Course from '#models/course'
import Group from '#models/group'
import Level from '#models/level'
import Person from '#models/person'
import SchoolYear from '#models/school_year'
import { activeOn, dayWithin } from '#services/calendar'
import type { Rights } from '#services/rights_service'

type PeopleQuery = ModelQueryBuilderContract<typeof Person, Person>

const inClassOf = (yearId: string) => (link: any) =>
  link
    .where('kind', 'class')
    .whereHas('group', (group: any) => group.where('school_year_id', yearId))

/**
 * The year just before another one, with the day that tells who is there: today,
 * or its last day once it is over.
 */
export async function findFormerYear(year: SchoolYear, day: string) {
  const former = await SchoolYear.query()
    .where('startsOn', '<', year.startsOn)
    .orderBy('startsOn', 'desc')
    .first()
  return former && { id: former.id, day: dayWithin(former, day) }
}

/**
 * Leaves out the pupils whose departure is known
 */
export const withoutDeparture = (query: any, column = 'id') =>
  query.whereNotIn(column, db.from('departures').select('pupil_id'))

/**
 * Keeps the pupils of the former year who have no class in the next one. Gadia
 * only knows that some leave the school once it has been told.
 */
export function keepToPlace(
  query: PeopleQuery,
  yearId: string,
  former: { id: string; day: string }
) {
  return query
    .whereHas('enrolments', (link) => activeOn(inClassOf(former.id)(link), former.day))
    .whereDoesntHave('enrolments', inClassOf(yearId))
    .where((stays) => withoutDeparture(stays))
}

const countOf = async (query: any) => {
  const [{ $extras }] = await query.count('* as total')
  return Number($extras.total)
}

/**
 * Keeps the pupils placed in a year, and their guardians, who still need a code
 * to come in. "action" is the right that shows these pupils.
 */
export function keepToActivate(
  query: PeopleQuery,
  year: SchoolYear,
  rights: Rights,
  action: Action
) {
  const isPlaced = (pupil: any) => pupil.whereHas('enrolments', inClassOf(year.id))
  return query
    .where((either) => {
      either.where((pupil) => isPlaced(pupil.where(rights.pupils(action))))
      either.orWhereHas('wards', (link) =>
        activeOn(link.whereNot('access', 'none'), dayWithin(year, rights.day))
          .where(rights.pupils(action, 'pupil_id'))
          .whereHas('pupil', isPlaced)
      )
    })
    .where((either) =>
      either
        .whereDoesntHave('account', () => {})
        .orWhereHas('account', (account) => account.where('status', 'pending'))
    )
}

/**
 * Counts what is ready for a year, and what is left to do. Only counts the
 * pupils that the person can see. Those of the last level most likely leave:
 * they are also counted apart.
 */
export async function readPreparation(yearId: string, rights: Rights) {
  const year = await SchoolYear.find(yearId)
  if (!year) throw new StructureNotFound()

  const seen = () => Person.query().where(rights.pupils('pupil.identity'))
  const groups = (kind: string) => countOf(Group.query().where({ schoolYearId: yearId, kind }))
  const courses = () => Course.query().where({ schoolYearId: yearId })
  const former = await findFormerYear(year, rights.day)
  const toPlace = () => former && keepToPlace(seen(), yearId, former)
  const lastLevel = await Level.query().orderBy('position', 'desc').first()
  const inLastLevel = (link: any) =>
    activeOn(inClassOf(former!.id)(link), former!.day).whereHas('group', (group: any) =>
      group.where('level_id', lastLevel!.id)
    )
  return {
    classes: await groups('class'),
    groups: await groups('group'),
    placed: await countOf(seen().whereHas('enrolments', inClassOf(yearId))),
    toPlace: former ? await countOf(toPlace()) : 0,
    lastLevel: lastLevel && {
      name: lastLevel.name,
      toPlace: former ? await countOf(toPlace()!.whereHas('enrolments', inLastLevel)) : 0,
    },
    courses: await countOf(courses()),
    coursesWithTeacher: await countOf(courses().whereHas('teachings', () => {})),
    accountsToActivate: await countOf(
      keepToActivate(Person.query(), year, rights, 'pupil.identity')
    ),
  }
}
