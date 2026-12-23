import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import Group from '#models/group'
import Level from '#models/level'
import Person from '#models/person'
import SchoolYear from '#models/school_year'

type Client = TransactionClientContract

export function createPerson(firstName = 'Paul', lastName = 'Martin', client?: Client) {
  return Person.create({ firstName, lastName }, { client })
}

/**
 * Creates the school year 2026-2027 with two classes and a group.
 */
export async function createStructure(client?: Client) {
  const options = { client }
  const year = await SchoolYear.create(
    { name: '2026-2027', startsOn: '2026-09-01', endsOn: '2027-08-31' },
    options
  )
  const level = await Level.create({ name: 'Seconde', position: 1 }, options)
  const base = { schoolYearId: year.id, levelId: level.id }
  const classA = await Group.create({ ...base, kind: 'class', name: '2de A' }, options)
  const classB = await Group.create({ ...base, kind: 'class', name: '2de B' }, options)
  const group = await Group.create({ ...base, kind: 'group', name: 'Espagnol 1' }, options)
  return { year, level, classA, classB, group }
}
