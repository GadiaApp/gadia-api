import type { ApiClient } from '@japa/api-client'
import type { Role } from '#contracts/session'
import type Person from '#models/person'
import Guardianship, { type GuardianAccess } from '#models/guardianship'
import { createPerson } from '#tests/helpers/people'
import { createReferenceSchool } from '#tests/helpers/school'
import { createStaff, signInAs } from '#tests/helpers/signed_in'

export async function addGuardian(
  guardian: Person,
  pupil: Person,
  access: GuardianAccess = 'full',
  dates: { startsOn?: string; endsOn?: string } = {}
) {
  const link = { guardianId: guardian.id, pupilId: pupil.id, access }
  return Guardianship.create({ ...link, startsOn: '2026-09-01', ...dates })
}

/**
 * The reference school with two fathers. Marc has a child in each class, and
 * Rémi only one, in 2de B.
 */
export async function createFamilies() {
  const school = await createReferenceSchool()
  const marc = await createPerson('Marc', 'Martin')
  const remi = await createPerson('Rémi', 'Roussel')
  await addGuardian(marc, school.paul)
  await addGuardian(marc, school.lea)
  await addGuardian(remi, school.pupilOfMartin)
  return { ...school, marc, remi }
}

/**
 * Someone of the staff who is signed in. With "levels", the role is limited to
 * them.
 */
export async function signInStaff(
  client: ApiClient,
  role: Extract<Role, 'school_life' | 'management' | 'admin'>,
  levels: string[] = []
) {
  const person = await createStaff(role, levels)
  return { person, browser: await signInAs(client, person.id) }
}
