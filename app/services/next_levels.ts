import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type SchoolYear from '#models/school_year'
import { findFormerYear } from '#services/year_preparation'

/**
 * Where each pupil goes in a year: the level of their class, or the one that goes with what they
 * chose, or the one where they wait for a class, or else the level above that of the former year
 */
const NEXT_LEVELS = `
  with placed as (
    select e.pupil_id, g.level_id, g.kind, g.is_waiting
    from enrolments e join groups g on g.id = e.group_id
    where g.school_year_id = :year and g.level_id is not null
  ), ranked as (
    select id, lead(id) over (order by position, name) as above from levels
  ), known as (
    select pupil_id, level_id, 1 as rank from placed where kind = 'class'
    union all
    select pupil_id, level_id, 2 from pupil_choices where school_year_id = :year
    union all
    select pt.pupil_id, t.level_id, 2
    from pupil_trainings pt join trainings t on t.id = pt.training_id
    where pt.school_year_id = :year
    union all
    select pupil_id, level_id, 3 from placed where is_waiting
    union all
    select e.pupil_id, ranked.above, 4
    from enrolments e
    join groups g on g.id = e.group_id and g.kind = 'class' and g.school_year_id = :former
    join ranked on ranked.id = g.level_id
    where e.starts_on <= :day and (e.ends_on is null or e.ends_on >= :day)
      and ranked.above is not null
  )
  select distinct on (pupil_id) pupil_id, level_id from known order by pupil_id, rank`

export async function readNextLevels(
  year: SchoolYear,
  day: string,
  client: QueryClientContract
): Promise<Map<string, string>> {
  const former = await findFormerYear(year, day)
  const { rows } = await client.rawQuery(NEXT_LEVELS, {
    ...{ year: year.id, former: former?.id ?? year.id, day: former?.day ?? day },
  })
  return new Map(rows.map((row: any) => [row.pupil_id, row.level_id]))
}
