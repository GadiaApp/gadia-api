import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import { NamesAnotherPupil } from '#exceptions/record_exceptions'
import Person from '#models/person'

interface Named {
  id: string
  firstName: string
  lastName: string
  usageName: string | null
}

const wordsOf = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}]+/u)
    .filter(Boolean)
    .join(' ')

const namesOf = ({ firstName, lastName, usageName }: Named) =>
  [firstName, lastName, usageName ?? ''].map(wordsOf).filter((name) => name.length > 1)

/**
 * Tells whether a text names somebody else than the pupil whom it is about. A name that they share,
 * such as the one of a sister, says nothing.
 */
export function namesAnother(text: string, pupilId: string, people: Named[]): boolean {
  const words = ` ${wordsOf(text)} `
  const own = new Set(people.filter(({ id }) => id === pupilId).flatMap(namesOf))
  return people
    .filter(({ id }) => id !== pupilId)
    .flatMap(namesOf)
    .some((name) => !own.has(name) && words.includes(` ${name} `))
}

interface Told {
  pupilId: string
  reason: string
  task: string | null
}

/**
 * Refuses what would tell a family who else was in an incident
 */
export async function checkNames(
  told: Told[],
  incidentPupils: string[],
  client: QueryClientContract
) {
  const ids = [...incidentPupils, ...told.map(({ pupilId }) => pupilId)]
  const people = await Person.query({ client }).whereIn('id', ids)
  const tells = ({ pupilId, reason, task }: Told) =>
    namesAnother(`${reason} ${task ?? ''}`, pupilId, people)
  if (told.some(tells)) throw new NamesAnotherPupil()
}
