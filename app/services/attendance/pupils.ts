import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import Person from '#models/person'
import { describeName } from '#services/names'

const CLASSES = `
  select distinct on (e.pupil_id) e.pupil_id as "pupilId", g.name
  from enrolments e join groups g on g.id = e.group_id and g.kind = 'class'
  where e.pupil_id = any(:pupils) and e.starts_on <= :day and (e.ends_on is null or e.ends_on >= :day)
  order by e.pupil_id, e.starts_on desc`

/**
 * Names of the pupils with their class on a day
 */
export async function namePupils(ids: Iterable<string>, day: string, client: QueryClientContract) {
  const pupilIds = [...new Set(ids)]
  const people = await Person.query({ client }).whereIn('id', pupilIds)
  const { rows } = await client.rawQuery(CLASSES, { pupils: pupilIds, day } as any)
  const classes = new Map<string, string>(
    rows.map((row: { pupilId: string; name: string }) => [row.pupilId, row.name])
  )
  return new Map(
    people.map((person) => [
      person.id,
      { ...describeName(person), className: classes.get(person.id) ?? null },
    ])
  )
}
