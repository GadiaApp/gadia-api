import db from '@adonisjs/lucid/services/db'

const HIDING = `
  select id from people where is_contact_confidential
  union
  select pupil_id from guardianships
  join people on people.id = guardian_id and people.is_contact_confidential
`

const FAMILIES = `
  with recursive hiding as (${HIDING}), family(id) as (
    select id from hiding
    union
    select case when link.pupil_id = family.id then link.guardian_id else link.pupil_id end
    from family
    join guardianships link on family.id in (link.pupil_id, link.guardian_id)
  )
  select family.id, exists (select from hiding where hiding.id = family.id) as is_hiding
  from family where family.id = any(?)
`

/**
 * Finds whose contacts must not leave the application in a file, whoever reads
 * them on the page. Somebody who hides their address is not reachable at all
 * through a file, nor is a pupil that they are responsible for. The rest of the
 * family only loses its postal address, which may be the same one: a new
 * partner, or a brother. The dates of the links do not count.
 */
export async function findProtectedContacts(personIds: string[]) {
  const { rows } = await db.rawQuery(FAMILIES, [personIds] as any)
  const found = rows as { id: string; is_hiding: boolean }[]
  return {
    contacts: new Set(found.filter((row) => row.is_hiding).map(({ id }) => id)),
    addresses: new Set(found.map(({ id }) => id)),
  }
}
