import type { QueryClientContract } from '@adonisjs/lucid/types/database'

const ACTIVE = (table: string) =>
  `${table}.starts_on <= o.held_on and (${table}.ends_on is null or ${table}.ends_on >= o.held_on)`

const COVERS = (table: string) => `${table}.school_year_id = o.school_year_id
    and ${table}.seen_until is null
    and (o.held_on, o.start_minute) < (${table}.ends_on, ${table}.end_minute)
    and (o.held_on, o.end_minute) > (${table}.starts_on, ${table}.start_minute)`

/**
 * The pupil "e" is out, with any of their classes or groups
 */
const PUPIL_IS_OUT = `exists (select from enrolments x
  join group_absences d on d.group_id = x.group_id and ${COVERS('d')}
  where x.pupil_id = e.pupil_id and ${ACTIVE('x')})`

/**
 * The group "g" is out itself, or each of its pupils is. A group without any pupil
 * yet tells nothing.
 */
const GROUP_IS_OUT = `(
  exists (select from group_absences d where d.group_id = g.group_id and ${COVERS('d')})
  or (exists (select from enrolments e where e.group_id = g.group_id and ${ACTIVE('e')})
    and not exists (select from enrolments e where e.group_id = g.group_id and ${ACTIVE('e')}
      and not ${PUPIL_IS_OUT})))`

/**
 * The outing "a" takes at least one pupil, or one group, of the lesson "o"
 */
const IS_CONCERNED = `exists (
  select from occurrence_groups g where g.occurrence_id = o.id and (g.group_id = a.group_id
    or exists (select from enrolments e join enrolments x on x.pupil_id = e.pupil_id
      where e.group_id = g.group_id and x.group_id = a.group_id
        and ${ACTIVE('e')} and ${ACTIVE('x')})))`

const ALL_OUT = `
  select distinct on (o.id) o.id, a.id as "absenceId" from occurrences o
  join group_absences a on ${COVERS('a')}
  where (:cancelled or not o.is_cancelled)
    and (:absence::uuid is null or a.id = :absence)
    and (:every or o.id = any(:ids))
    and (o.held_on > :day or (o.held_on = :day and o.start_minute > :minute))
    and ${IS_CONCERNED}
    and not exists (
      select from occurrence_groups g where g.occurrence_id = o.id and not ${GROUP_IS_OUT})
  order by o.id, a.id`

interface Search {
  /**
   * Only the lessons that this outing concerns
   */
  absenceId?: string
  ids?: string[]

  /**
   * Also looks at the lessons that are already cancelled
   */
  withCancelled?: boolean
  now: { day: string; minute: number }
}

/**
 * Lists the lessons to come whose pupils are all out, in one or several outings.
 */
export async function findAllOut(
  { absenceId, ids, withCancelled = false, now }: Search,
  client: QueryClientContract
): Promise<{ id: string; absenceId: string }[]> {
  const { rows } = await client.rawQuery(ALL_OUT, {
    absence: absenceId ?? null,
    every: ids === undefined,
    ids: ids ?? [],
    cancelled: withCancelled,
    ...now,
  } as any)
  return rows
}
