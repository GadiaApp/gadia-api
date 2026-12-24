import db from '@adonisjs/lucid/services/db'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type { HeldRole } from '#contracts/rights'

const isActive = (table: string) =>
  `${table}.starts_on <= :day and (${table}.ends_on is null or ${table}.ends_on >= :day)`

/**
 * A link without a last day stops with the school year of its group
 */
const IN_YEAR = `
  join groups on groups.id = link.group_id
  join school_years on school_years.id = groups.school_year_id
    and :day between school_years.starts_on and school_years.ends_on
`

const ROLES_OF_PERSON = `
  select 'pupil' as role, null::uuid[] as levels where exists
    (select from enrolments link ${IN_YEAR} where pupil_id = :person and ${isActive('link')})
  union all select 'guardian', null where exists
    (select from guardianships link
      where guardian_id = :person and access <> 'none' and ${isActive('link')})
  union all select 'teacher', null where exists
    (select from teachings link ${IN_YEAR} where teacher_id = :person and ${isActive('link')})
  union all select role,
    (select array_agg(level_id) from staff_role_levels where staff_role_id = link.id)
    from staff_roles link where person_id = :person and ${isActive('link')}
`

/**
 * Lists what a person is in the school on a day. Only the links say it: they
 * are read again each time, so that a removal applies at once.
 */
export async function rolesOf(
  person: string,
  day: string,
  client: QueryClientContract = db.connection()
): Promise<HeldRole[]> {
  const { rows } = await client.rawQuery(ROLES_OF_PERSON, { person, day })
  return rows.map(({ role, levels }: { role: HeldRole['role']; levels: string[] | null }) => ({
    role,
    levelIds: levels,
  }))
}
