import Enrolment from '#models/enrolment'
import Person from '#models/person'
import Photo from '#models/photo'
import { byName, describeName } from '#services/names'
import { isFollowed } from '#services/pupil_scope'
import { matchNames, type PhotoRule } from '#services/photos/name_match'
import type { Rights } from '#services/rights_service'
import { rolesOfAll } from '#services/role_service'

export const PHOTO_KINDS = ['pupils', 'teachers', 'staff'] as const
export type PhotoKind = (typeof PHOTO_KINDS)[number]

const withoutDeparture = `not exists (select from departures d where d.pupil_id = people.id)`

/**
 * Those who can have a photo: the pupils who stay, the teachers, or the others who work at the
 * school
 */
async function listPeople(kind: PhotoKind, rights: Rights): Promise<Person[]> {
  if (kind === 'pupils')
    return Person.query()
      .where(rights.pupils('photo.import'))
      .whereRaw(isFollowed('people.id', '?'), [rights.day])
      .whereRaw(withoutDeparture)
  const people = await Person.query().where((works) =>
    works.whereHas('teachings', () => {}).orWhereHas('staffRoles', () => {})
  )
  const roles = await rolesOfAll(
    people.map(({ id }) => id),
    rights.day
  )
  return people.filter(({ id }) => {
    const held = roles.get(id) ?? []
    const isTeacher = held.includes('teacher')
    const isOther = held.some((role) => !['teacher', 'pupil', 'guardian'].includes(role))
    return kind === 'teachers' ? isTeacher : isOther
  })
}

/**
 * The name of the last class of each pupil
 */
async function readClasses(pupilIds: string[]) {
  const links = await Enrolment.query()
    .where('kind', 'class')
    .whereIn('pupilId', pupilIds)
    .preload('group')
    .orderBy('startsOn')
  return new Map(links.map(({ pupilId, group }) => [pupilId, group.name]))
}

/**
 * Tells whose photo each file is, and who would still have none. Nothing is written: the files
 * are still on the computer of the person.
 */
export async function matchPhotos(
  { kind, rule, names }: { kind: PhotoKind; rule: PhotoRule; names: string[] },
  rights: Rights
) {
  const people = await listPeople(kind, rights)
  const ids = people.map(({ id }) => id)
  const classes = kind === 'pupils' ? await readClasses(ids) : new Map<string, string>()
  const describe = (person: Person) => ({
    ...describeName(person),
    className: classes.get(person.id) ?? null,
  })
  const byId = new Map(people.map((person) => [person.id, person]))
  const matches = matchNames(names, rule, people)
  const photos = await Photo.query().whereIn('personId', ids)
  const served = new Set([
    ...photos.map(({ personId }) => personId),
    ...matches.flatMap(({ personId }) => personId ?? []),
  ])
  return {
    matches: matches.map(({ personId, doubt }) => {
      const person = personId === null ? undefined : byId.get(personId)
      return { doubt, person: person ? describe(person) : null }
    }),
    withoutPhoto: people
      .filter(({ id, isPhotoAllowed }) => isPhotoAllowed && !served.has(id))
      .map(describe)
      .sort(byName),
  }
}
