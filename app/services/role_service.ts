import db from '@adonisjs/lucid/services/db'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type { Role } from '#contracts/session'

const ACTIVE = 'starts_on <= :day and (ends_on is null or ends_on >= :day)'

const ROLES_OF_PERSON = `
  select 'pupil' as role where exists
    (select from enrolments where pupil_id = :person and ${ACTIVE})
  union all select 'guardian' where exists
    (select from guardianships where guardian_id = :person and access <> 'none' and ${ACTIVE})
  union all select 'teacher' where exists
    (select from teachings where teacher_id = :person and ${ACTIVE})
  union all select distinct role from staff_roles where person_id = :person and ${ACTIVE}
`

/**
 * Lists what a person is in the school on a day. Only the links say it: they
 * are read again each time, so that a removal applies at once.
 */
export async function rolesOf(
  person: string,
  day: string,
  client: QueryClientContract = db.connection()
): Promise<Role[]> {
  const { rows } = await client.rawQuery(ROLES_OF_PERSON, { person, day })
  return rows.map(({ role }: { role: Role }) => role)
}
