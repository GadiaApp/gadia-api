import db from '@adonisjs/lucid/services/db'
import type { ClassTrait } from '#contracts/class_plan'
import type { PlanType } from '#contracts/pupil_record'
import type SchoolYear from '#models/school_year'
import type { TraitValues } from '#services/year_plan/trait_counts'
import { findFormerYear } from '#services/year_preparation'

interface Facts {
  pupil_id: string
  group_id: string | null
  level_id: string | null
  birth_year: string | null
  plan_types: string[]
}

/**
 * The class of each pupil in the former year, the year of their birth, and the plans on which the
 * family has agreed
 */
const FACTS = `
  select p.id as pupil_id, former.group_id, former.level_id,
    to_char(p.birth_date, 'YYYY') as birth_year,
    array(
      select distinct sp.type from support_plans sp
      where sp.pupil_id = p.id and sp.type = any(:types)
        and sp.agreed_on is not null and sp.ends_on >= :today
    ) as plan_types
  from people p
  left join lateral (
    select e.group_id, g.level_id
    from enrolments e join groups g on g.id = e.group_id
    where e.pupil_id = p.id and e.kind = 'class' and g.school_year_id = :former
      and e.starts_on <= :day and (e.ends_on is null or e.ends_on >= :day)
    limit 1
  ) former on true
  where p.id = any(:pupils)`

const listOf = (value: string | null) => (value === null ? [] : [value])

/**
 * Reads what pupils have in common. Like their behaviour, it is computed each time and never
 * written: only the number of pupils of each class is.
 */
export async function readTraits(
  { year, levelId, day }: { year: SchoolYear; levelId: string; day: string },
  planTypes: PlanType[],
  pupilIds: string[]
): Promise<Record<ClassTrait, TraitValues>> {
  const former = await findFormerYear(year, day)
  const { rows } = await db.rawQuery(FACTS, {
    ...{ former: former?.id ?? null, day: former?.day ?? day, today: day },
    ...{ types: planTypes, pupils: pupilIds },
  })
  const valuesOf = (read: (facts: Facts) => string[]): TraitValues =>
    new Map(rows.map((facts: Facts) => [facts.pupil_id, read(facts)]))
  return {
    repeaters: valuesOf((one) => (one.level_id === levelId ? ['repeater'] : [])),
    ages: valuesOf((one) => listOf(one.birth_year)),
    formerClasses: valuesOf((one) => listOf(one.group_id)),
    supportPlans: valuesOf((one) => one.plan_types),
  }
}
