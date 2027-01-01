import db from '@adonisjs/lucid/services/db'
import type SchoolYear from '#models/school_year'
import { PUNISHMENTS, SANCTIONS } from '#contracts/pupil_record'
import { findFormerYear } from '#services/year_preparation'

interface Behaviour {
  /**
   * 0 for nothing, 1 for a little, 2 for what has to be spread first
   */
  band: number

  /**
   * Whether the pupil had a punishment or a sanction
   */
  isMarked: boolean
}

const PUNISHMENTS_TO_SPREAD = 3

const list = (types: readonly string[]) => types.map((type) => `'${type}'`).join(', ')

/**
 * What was decided for each pupil during the former year, and the incidents that they caused.
 * A victim or a witness does not count, nor does a decision that is prepared or cancelled.
 */
const FORMER_RECORDS = `
  select pupil_id,
    cast(sum(sanctions) as int) as sanctions,
    cast(sum(punishments) as int) as punishments,
    cast(sum(incidents) as int) as incidents
  from (
    select pupil_id, cast(type in (${list(SANCTIONS)}) as int) as sanctions,
      cast(type in (${list(PUNISHMENTS)}) as int) as punishments, 0 as incidents
    from measures
    where state in ('given', 'done', 'missed') and given_on between :start and :end
    union all
    select ip.pupil_id, 0, 0, 1
    from incident_people ip join incidents i on i.id = ip.incident_id
    where ip.part = 'author' and i.happened_on between :start and :end
  ) records
  group by pupil_id`

/**
 * Sorts the pupils who have a record in the year that ends. It is computed each time and never
 * written: only the number of pupils of each class is.
 */
export async function readBehaviour(
  year: SchoolYear,
  day: string
): Promise<Map<string, Behaviour>> {
  const former = await findFormerYear(year, day)
  if (!former) return new Map()
  const { startsOn, endsOn } = await db
    .from('school_years')
    .where('id', former.id)
    .select(db.raw('starts_on::text as "startsOn"'), db.raw('ends_on::text as "endsOn"'))
    .first()
  const { rows } = await db.rawQuery(FORMER_RECORDS, { start: startsOn, end: endsOn })
  return new Map(
    rows.map(({ pupil_id: id, sanctions, punishments, incidents }: any) => {
      const isToSpread = sanctions > 0 || punishments >= PUNISHMENTS_TO_SPREAD
      const isLight = punishments > 0 || incidents > 0
      const band = isToSpread ? 2 : Number(isLight)
      return [id, { band, isMarked: sanctions + punishments > 0 }]
    })
  )
}
