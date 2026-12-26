import db from '@adonisjs/lucid/services/db'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type { HeldRole } from '#contracts/rights'
import { hasArrived, isFollowed } from '#services/pupil_scope'

const isActive = (table: string) =>
  `${table}.starts_on <= :day and (${table}.ends_on is null or ${table}.ends_on >= :day)`

/**
 * A link without a last day stops with the school year of its course
 */
const TAUGHT_IN_YEAR = `
  join courses on courses.id = link.course_id
  join school_years on school_years.id = courses.school_year_id
    and :day between school_years.starts_on and school_years.ends_on
`

const rolesQuery = (person: string) => `
  select 'pupil' as role, null::uuid[] as levels where exists
    (select from people where people.id = ${person}
      and ${isFollowed('people.id', ':day')} and ${hasArrived('people.id', ':day')})
  union all select 'guardian', null where exists
    (select from guardianships link
      where guardian_id = ${person} and access <> 'none' and ${isActive('link')}
        and ${isFollowed('link.pupil_id', ':day')})
  union all select 'teacher', null where exists
    (select from teachings link ${TAUGHT_IN_YEAR} where teacher_id = ${person} and ${isActive('link')})
  union all select role,
    (select array_agg(level_id) from staff_role_levels where staff_role_id = link.id)
    from staff_roles link where person_id = ${person} and ${isActive('link')}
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
  const { rows } = await client.rawQuery(rolesQuery(':person'), { person, day })
  return rows.map(({ role, levels }: { role: HeldRole['role']; levels: string[] | null }) => ({
    role,
    levelIds: levels,
  }))
}

/**
 * Same as rolesOf for many people, without the levels
 */
export async function rolesOfAll(
  people: string[],
  day: string,
  client: QueryClientContract = db.connection()
): Promise<Map<string, HeldRole['role'][]>> {
  const { rows } = await client.rawQuery(
    `select p.id, array_agg(held.role) as roles
     from unnest(:people::uuid[]) as p(id), lateral (${rolesQuery('p.id')}) held
     group by p.id`,
    { people, day }
  )
  return new Map(
    rows.map(({ id, roles }: { id: string; roles: HeldRole['role'][] }) => [id, roles])
  )
}

const WORKERS = `
  select person_id as id from staff_roles
    where person_id = any(:people) and (ends_on is null or ends_on >= :day)
  union select teacher_id from teachings
    join courses on courses.id = course_id
    join school_years on school_years.id = school_year_id
    where teacher_id = any(:people) and school_years.ends_on >= :day
      and (teachings.ends_on is null or teachings.ends_on >= :day)
`

/**
 * Keeps those who teach or have a role, on this day or later
 */
export async function workersAmong(
  people: string[],
  day: string,
  client: QueryClientContract
): Promise<Set<string>> {
  const { rows } = await client.rawQuery(WORKERS, { people, day })
  return new Set(rows.map(({ id }: { id: string }) => id))
}
