import db from '@adonisjs/lucid/services/db'
import type { ModelQueryBuilderContract } from '@adonisjs/lucid/types/model'
import { StructureNotFound } from '#exceptions/structure_exceptions'
import Course from '#models/course'
import Group from '#models/group'
import Guardianship from '#models/guardianship'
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
    .whereNotIn('id', db.from('departures').select('pupil_id'))
}

const countOf = async (query: any) => {
  const [{ $extras }] = await query.count('* as total')
  return Number($extras.total)
}

/**
 * Counts what is ready for a year, and what is left to do. Only counts the
 * pupils that the person can see.
 */
export async function readPreparation(yearId: string, rights: Rights) {
  const year = await SchoolYear.find(yearId)
  if (!year) throw new StructureNotFound()

  const seen = () => Person.query().where(rights.pupils('pupil.identity'))
  const groups = (kind: string) => countOf(Group.query().where({ schoolYearId: yearId, kind }))
  const courses = () => Course.query().where({ schoolYearId: yearId })
  const former = await findFormerYear(year, rights.day)
  const placed = await seen().whereHas('enrolments', inClassOf(yearId)).select('id')
  return {
    classes: await groups('class'),
    groups: await groups('group'),
    placed: placed.length,
    toPlace: former ? await countOf(keepToPlace(seen(), yearId, former)) : 0,
    courses: await countOf(courses()),
    coursesWithTeacher: await countOf(courses().whereHas('teachings', () => {})),
    accountsToActivate: await countToActivate(
      placed.map(({ id }) => id),
      dayWithin(year, rights.day)
    ),
  }
}

/**
 * Pupils and guardians who still need a code to come in
 */
async function countToActivate(pupilIds: string[], day: string) {
  const links = await activeOn(Guardianship.query().whereIn('pupilId', pupilIds), day)
    .whereNot('access', 'none')
    .select('guardianId')
  const ids = new Set([...pupilIds, ...links.map(({ guardianId }) => guardianId)])
  return countOf(
    Person.query()
      .whereIn('id', [...ids])
      .where((either) =>
        either
          .whereDoesntHave('account', () => {})
          .orWhereHas('account', (account) => account.where('status', 'pending'))
      )
  )
}
